import { PageDocSchema, type PageDoc } from "@epaper/core";
import { DEFAULT_PRINT_PROFILE, exportPressPdf, exportScreenPdf, loadPrintProfile, pageDocsToModel, toCXML, type EditionPage } from "@epaper/export";
import { packEditionIdml, type PackedAsset } from "@epaper/idml";
import { prisma } from "../db.js";
import { articlesForRender, driver, day, edRef, emitWebhook, enqueue, loadArticles, storeFile, type JobCtx } from "../ctx.js";
import { pool } from "../pool.js";
import { publishEvent } from "../events.js";
import { templateSet } from "../templates.js";
import type { Envelope } from "../main.js";
import { editionFrozen } from "../frozen.js";

const logLine = (msg: string) => ({ at: new Date().toISOString(), msg });

/** An edition as the renderers need it: pages with their templates, and the stories with pictures inlined. Reads only (a "web" size may add a small copy of a picture). */
export async function editionForRender(paper_id: string, edition_id: string, size: "web" | "original") {
  const ed = await prisma.edition.findUniqueOrThrow({ where: { id: edition_id } });
  const paper = await prisma.paper.findUniqueOrThrow({ where: { id: paper_id } });
  const rows = await prisma.page.findMany({ where: { edition_id: ed.id, deleted_at: null }, orderBy: { no: "asc" } });
  if (!rows.length) throw new Error("This edition has no pages.");
  const templates = templateSet(ed.template_set);
  const docs = rows.map((r) => PageDocSchema.parse(r.doc));
  const pages: EditionPage[] = docs.map((doc, i) => ({ doc, template: templates.find((t) => t.id === doc.page.template) ?? templates.find((t) => t.id === rows[i]!.template_id) ?? templates[0]! }));
  const ids = [...new Set(docs.flatMap((d) => d.items.map((i) => i.article_id).filter(Boolean) as string[]))];
  const articles = await articlesForRender(paper_id, await loadArticles(paper_id, { ids }), { size });
  return { ed, paper, pages, docs, articles };
}

/** The print profile a paper uses: its own setting (theme.print_profile), else the newspaper default. */
export const printProfileFor = (paper: { theme: unknown }) => loadPrintProfile((paper.theme as { print_profile?: string } | null)?.print_profile || DEFAULT_PRINT_PROFILE);

/** Make one export: screen PDF (+ its D4 snapshot), print PDF (+ pages zip and preflight report), ContentXML or IDML, written once into the files store. Done exports are never redone. The edition and its pages are only read. */
export async function exportRun(e: Envelope, job: JobCtx) {
  const ex = await prisma.export.findFirst({ where: { id: e.payload.export_id, paper_id: e.paper_id } });
  if (!ex || ex.status === "done") return;
  const log: any[] = [...((ex.log as any[]) ?? [])];
  const save = (status: string, extra: Record<string, unknown> = {}) => prisma.export.update({ where: { id: ex.id }, data: { status, log, ...extra } });
  try {
    log.push(logLine("started"));
    await save("running");
    const { ed, paper, pages, docs, articles } = await editionForRender(e.paper_id, ex.edition_id!, ex.format === "pdf_screen" ? "web" : "original");

    if (ex.format === "cxml") {
      const xml = toCXML(pageDocsToModel(docs as PageDoc[], articles));
      const f = await storeFile(e.paper_id, "cxml", "xml", Buffer.from(xml, "utf8"));
      log.push(logLine(`ContentXML written (${f.size} bytes)`));
      await save("done", { file_key: f.key, file_name: `${paper.slug}_${day(ed.date)}.xml`, finished_at: new Date() });
    } else if (ex.format === "pdf_screen") {
      const r = await pool.withBrowser((browser) => exportScreenPdf({ paper: paper.slug, date: day(ed.date), pages, articles, browser }));
      const pdf = await storeFile(e.paper_id, "pdf", "pdf", r.edition.bytes);
      const snap = await pool.withEngine((eng) => eng.snapshot(edRef(ed.id), pages, articles));
      const sf = await storeFile(e.paper_id, "snapshot", "json", Buffer.from(JSON.stringify(snap)));
      log.push(logLine(`PDF written: ${pages.length} pages, ${r.w_mm}x${r.h_mm} mm, ${pdf.size} bytes, ${r.elapsed_ms} ms`));
      await save("done", { file_key: pdf.key, snapshot_key: sf.key, file_name: r.edition.name, finished_at: new Date() });
      if (e.payload.build_epaper !== false && !editionFrozen(ed) && !ed.removed_at) {
        let ep = await prisma.epEdition.findFirst({ where: { paper_id: e.paper_id, export_id: ex.id } });
        if (!ep) ep = await prisma.epEdition.create({ data: { paper_id: e.paper_id, date: ed.date, source: "export", export_id: ex.id, edition_id: ed.id, pdf_key: pdf.key, pdf_hash: pdf.hash, status: "building" } });
        await enqueue("epaper.build", e.paper_id, { ep_edition_id: ep.id }, `build:${ep.id}`);
      }
    } else if (ex.format === "pdf_press") {
      const profile = printProfileFor(paper);
      const progress = async (msg: string, pct: number) => {
        const last = log[log.length - 1];
        if (last?.msg === msg) last.pct = Math.max(pct, last.pct ?? 0);
        else log.push({ ...logLine(msg), pct });
        await save("running");
      };
      let chain = Promise.resolve();
      const r = await pool.withBrowser((browser) => exportPressPdf({ paper: paper.slug, date: day(ed.date), pages, articles, browser, profile, onProgress: (m, p) => (chain = chain.then(() => progress(m, p).then(() => {}))) }));
      await chain;
      const file = await storeFile(e.paper_id, "print", "pdf", r.edition.bytes);
      const zip = await storeFile(e.paper_id, "print-pages", "zip", r.zip.bytes);
      const report = await storeFile(e.paper_id, "preflight", "pdf", r.report.bytes);
      const ppis = r.preflight.pages.map((p) => p.min_ppi).filter((v): v is number => v !== null);
      const inks = r.preflight.pages.map((p) => p.max_ink_pct).filter((v): v is number => v !== null);
      const failed = [...r.preflight.pages.flatMap((p) => p.rules.filter((x) => !x.pass).map((x) => `Page ${p.page}, ${x.label}: ${x.detail}`)), ...(r.pass ? [] : r.preflight.edition_problems.slice(0, 3).map((x) => `Whole edition, ${x}`))].slice(0, 20);
      log.push({
        ...logLine(`Print PDF written: ${pages.length} pages, ${profile.standard}, preflight ${r.pass ? "passed" : "NOT passed"}, ${r.elapsed_ms} ms`),
        press: {
          pass: r.pass, profile: profile.name, standard: profile.standard,
          max_ink_pct: inks.length ? Math.max(...inks) : null, min_ppi: ppis.length ? Math.min(...ppis) : null,
          zip_key: zip.key, zip_name: r.zip.name, report_key: report.key, report_name: r.report.name, failed,
          pages: r.preflight.pages.map((p) => ({ page: p.page, max_ink_pct: p.max_ink_pct, min_ppi: p.min_ppi, rules: p.rules.map((x) => ({ id: x.id, pass: x.pass, detail: x.detail.slice(0, 200) })) })),
        },
      });
      await save("done", { file_key: file.key, file_name: r.edition.name, finished_at: new Date() });
    } else if (ex.format === "idml") {
      const snap = await pool.withEngine((eng) => eng.snapshot(edRef(ed.id), pages, articles));
      // pictures: the originals in the files store, named by asset id inside Links/
      const assetIds = [...new Set(snap.pages.flatMap((p) => p.frames.map((f) => f.asset_id).filter(Boolean) as string[]))];
      const rows = assetIds.length ? await prisma.asset.findMany({ where: { paper_id: e.paper_id, asset_id: { in: assetIds }, status: "ready", orig_key: { not: null } } }) : [];
      const assets: PackedAsset[] = [];
      for (const r of rows) {
        try {
          assets.push({ asset_id: r.asset_id, ext: r.orig_key!.split(".").pop()!, bytes: await driver.get(r.orig_key!), ...(r.w && r.h ? { w_px: r.w, h_px: r.h } : {}) });
        } catch { /* reported as missing below */ }
      }
      const fontStyles = Object.assign({}, ...pages.map((p) => p.template.idml?.font_styles ?? {})) as Record<string, string>;
      const base = `${paper.slug}_${day(ed.date)}`;
      const r = await packEditionIdml(snap, assets, base, { fontStyles, indicComposer: "HL Composer Optyca" });
      for (const id of r.missing) log.push(logLine(`A photo (${id}) is not in the files store. Its frame is in the file, but InDesign will show a missing link until you relink it.`));
      for (const a of assets) if (a.ext === "webp") log.push(logLine(`Photo ${a.asset_id} is a WebP file. InDesign before 2023 cannot place WebP; convert it or relink.`));
      const f = await storeFile(e.paper_id, "idml", "zip", Buffer.from(r.zip));
      const sf = await storeFile(e.paper_id, "snapshot", "json", Buffer.from(JSON.stringify(snap)));
      log.push(logLine(`InDesign package written: ${pages.length} pages, ${r.linked.length} linked photos, ${r.idml.styles.length} paragraph styles (${r.idml.styles.join(", ")}), ${f.size} bytes`));
      await save("done", { file_key: f.key, snapshot_key: sf.key, file_name: `${base}.zip`, finished_at: new Date() });
    } else throw new Error(`The ${ex.format} export is not available.`);
    await emitWebhook(e.paper_id, "export.ready", { event: "export.ready", paper: paper.slug, edition: day(ed.date), format: ex.format, export_id: ex.id });
    await publishEvent({ type: "edition.exported", paper_id: e.paper_id, export_id: ex.id, edition_id: ed.id, format: ex.format, status: "done" });
  } catch (err) {
    log.push(logLine(`failed: ${(err as Error).message}`));
    await save(job.final ? "failed" : "queued", job.final ? { finished_at: new Date() } : {}).catch(() => {});
    if (job.final) await publishEvent({ type: "edition.exported", paper_id: e.paper_id, export_id: ex.id, edition_id: ex.edition_id ?? null, format: ex.format, status: "failed" });
    throw err;
  }
}
