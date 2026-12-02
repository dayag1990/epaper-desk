/**
 * Press PDF: the same HTML pages as the screen PDF (so every line breaks the same), printed with the original photos,
 * converted in place to newsprint CMYK (see convert.ts), then checked.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";
import { chromium, type Page } from "playwright";
import { pxToPt } from "@epaper/layout";
import { buildPrintHtml, chromiumPdf, exactBoxes, type EditionPage, type PdfFile, type ScreenPdfOptions } from "../pdf.js";
import { convertToPrint, onePage } from "./convert.js";
import { finalizePdf } from "./finalize.js";
import { openProblems, pdfText, preflightPage, type PagePreflight } from "./preflight.js";
import { findIcc, loadPrintProfile, type PrintProfile } from "./profile.js";
import { reportPdf, type PreflightResult } from "./report.js";

export interface PressPdfOptions extends Omit<ScreenPdfOptions, "images" | "perPage"> {
  profile?: PrintProfile;
  /** Called as the work moves on, in plain words, with a 0-100 figure. */
  onProgress?: (message: string, percent: number) => void | Promise<void>;
}
export interface PressPdfResult {
  /** True only when every rule passes on every page file and on the whole-edition file. */
  pass: boolean;
  edition: PdfFile;
  pages: PdfFile[];
  zip: PdfFile;
  report: PdfFile;
  preflight: PreflightResult;
  elapsed_ms: number;
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-");
export const pressNames = (paper: string, date: string) => {
  const base = `${slug(paper)}_${slug(date)}`;
  return {
    page: (no: number) => `${base}_P${String(no).padStart(2, "0")}.pdf`,
    edition: `${base}_print.pdf`, zip: `${base}_print_pages.zip`, report: `${base}_preflight.pdf`,
  };
};

/**
 * Colour changes only, nothing that can move a letter: ink and rules pure black, paper white (the newsprint is the paper
 * colour), nothing see-through. A hairline thinner than the press limit is thickened.
 */
export function printCss(pages: readonly EditionPage[], p: Pick<PrintProfile, "min_hairline_pt">): string {
  const t = pages[0]!.template;
  const minPx = p.min_hairline_pt / pxToPt(1, t);
  const thin = pages.some((x) => (x.template.finish?.hair_px ?? 1) < minPx);
  return `html,body,.sheetbox{background:#fff!important}
.page{--ink:#000!important;--rule:#000!important;background:#fff!important}
.page .cap,.page .cap .credit,.page .jump{color:#000!important}
.page .body{column-rule-color:#000!important}
.page .mast .tag{opacity:1!important}
.page .fig{background:transparent!important}
.page .k-ad .fig{border-color:#000!important}
${thin ? `.page.ruled{--hair:${(Math.ceil(minPx * 100) / 100).toFixed(2)}px!important}` : ""}`;
}

/** PDF/X-1a has no transparency: pictures with a see-through background (cut-outs) are laid on paper white. The text wrap is already set. */
async function flattenPictures(page: Page) {
  await page.evaluate(async () => {
    for (const img of Array.from(document.images)) {
      if (!/^data:image\/(png|webp|gif)/.test(img.src) || !img.naturalWidth) continue;
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0);
      img.src = c.toDataURL("image/jpeg", 0.95);
      await img.decode();
    }
  });
}

async function pooled<T, R>(items: readonly T[], size: number, fn: (x: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i]!, i); }));
  return out;
}

/** The print PDF of an edition. Reads the pages and pictures; changes nothing. */
export async function exportPressPdf(opts: PressPdfOptions): Promise<PressPdfResult> {
  const t0 = Date.now();
  const profile = opts.profile ?? loadPrintProfile();
  const icc = findIcc(profile);
  const say = async (m: string, pct: number) => { await opts.onProgress?.(m, pct); };
  const names = pressNames(opts.paper, opts.date);
  const articles = opts.articles ?? [];
  const parallel = Math.max(1, Math.min(4, Number(process.env.PRESS_CONCURRENCY ?? 3)));
  const dir = await mkdtemp(join(tmpdir(), "press-"));
  const browser = opts.browser ?? (await chromium.launch());
  try {
    await say("Drawing the pages with the original photos", 5);
    const built = buildPrintHtml(opts.pages, articles, `${opts.paper} ${opts.date}`);
    const html = built.html.replace("</style>", `\n${printCss(opts.pages, profile)}\n</style>`);
    const drawn = await exactBoxes(await chromiumPdf(browser, html, built.w_mm, built.h_mm, flattenPictures), built.w_mm, built.h_mm);
    const count = (await PDFDocument.load(drawn)).getPageCount();
    if (count !== opts.pages.length) throw new Error(`The pages drew as ${count} sheets instead of ${opts.pages.length}.`);
    const drawnFile = join(dir, "drawn.pdf");
    await writeFile(drawnFile, drawn);
    await say("Converting to newspaper CMYK", 20);
    const converted = await convertToPrint(drawn, profile, icc.path, dir);
    const numbers = opts.pages.map((p) => p.doc.page.no);
    const jobs: { name: string; page?: number }[] = [{ name: names.edition }, ...numbers.map((no, i) => ({ name: names.page(no), page: i }))];
    const files = await pooled(jobs, parallel, async (j) => {
      const raw = j.page === undefined ? converted.bytes : await onePage(converted.bytes, j.page);
      const out = join(dir, j.name);
      const bytes = await finalizePdf(raw, { w_mm: built.w_mm, h_mm: built.h_mm, profile, icc: icc.bytes, title: j.name.replace(/\.pdf$/, "") });
      await writeFile(out, bytes);
      return { name: j.name, bytes, path: out };
    });
    let done = 0;
    const [edition, ...pageFiles] = files as [(typeof files)[number], ...(typeof files)[number][]];

    await say("Checking every page (preflight)", 56);
    const texts = await pooled(numbers, parallel, (_n, i) => pdfText(drawnFile, i + 1));
    const common = { w_mm: built.w_mm, h_mm: built.h_mm, profile, icc_sha256: profile.icc.sha256 };
    const checked = async (p: Promise<PagePreflight>) => { const r = await p; await say("Checking every page (preflight)", 56 + Math.round((36 * ++done) / (2 * count))); return r; };
    const pages = await pooled(pageFiles, parallel, (f, i) => checked(preflightPage({ ...common, file: f.path, page: numbers[i]!, single: true, source_text: texts[i] }, f.bytes)));
    const opens = await openProblems(edition.path);
    const inEdition = await pooled(numbers, parallel, (no, i) => checked(preflightPage({ ...common, file: edition.path, page: no, pdf_page: i + 1, single: false, source_text: texts[i] }, edition.bytes, opens)));
    const editionProblems = inEdition.flatMap((r) => r.rules.filter((x) => !x.pass).map((x) => `P${String(r.page).padStart(2, "0")} ${x.label}: ${x.detail}`));
    if ((await PDFDocument.load(edition.bytes)).getPageCount() !== count) editionProblems.push("the page count is wrong");

    await say("Writing the preflight report", 94);
    const preflight: PreflightResult = {
      pass: pages.every((p) => p.pass) && !editionProblems.length,
      paper: opts.paper, date: opts.date, profile, pages, edition_problems: editionProblems,
      at: new Date().toISOString().slice(0, 16).replace("T", " "),
    };
    const report: PdfFile = { name: names.report, bytes: await reportPdf(browser, preflight) };
    const zip = new JSZip();
    for (const f of pageFiles) zip.file(f.name, f.bytes);
    const result: PressPdfResult = {
      pass: preflight.pass,
      edition: { name: edition.name, bytes: edition.bytes },
      pages: pageFiles.map((f, i) => ({ name: f.name, bytes: f.bytes, page: numbers[i] })),
      zip: { name: names.zip, bytes: Buffer.from(await zip.generateAsync({ type: "nodebuffer", compression: "STORE" })) },
      report, preflight, elapsed_ms: 0,
    };
    if (opts.outDir) {
      await mkdir(opts.outDir, { recursive: true });
      for (const f of [result.edition, ...result.pages, result.zip, report]) await writeFile(join(opts.outDir, f.name), f.bytes);
      await writeFile(join(opts.outDir, names.report.replace(/\.pdf$/, ".json")), JSON.stringify(preflight, null, 2));
    }
    result.elapsed_ms = Date.now() - t0;
    return result;
  } finally {
    if (!opts.browser) await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
}
