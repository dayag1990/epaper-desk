// Plan the 40 Tamil fixture articles with one template set, as the worker does, without a running stack: prints fill and body
// size per page and writes the edition PDF (and one PDF + PNG of the page asked for) into an output folder.
// Usage: pnpm -r build && npx tsx scripts/tamil-preview.mts <set> <out dir> [--page 3] [--photos <folder of the demo photos>]
//        [--no-images] [--justify word|inter-character] [--masthead name] [--fixed]  (--fixed: keep the set's own demo furniture)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import type { Article } from "@epaper/core";
import { createRssConnector, MemoryArticleStore, RSS_DEFAULT_MAPPING, syncSource } from "../packages/connectors/src/index.js";
import { LayoutEngine, autoPlan, formatEditionDate, loadTemplateSet, pxToPt, withJustifyMode } from "../packages/layout/dist/index.js";
import { exportScreenPdf } from "../packages/export/dist/index.js";
import { tamilArticles } from "../tests/ta-type/lib/tamil.js";

const [setName, outArg] = process.argv.slice(2);
if (!setName || !outArg) { console.error("Say which template set and which output folder: npx tsx scripts/tamil-preview.mts <set> <out dir>"); process.exit(2); }
const arg = (k: string, d = "") => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1]! : d; };
const out = resolve(outArg);
mkdirSync(out, { recursive: true });
const pageNo = Number(arg("--page", "3"));
const photos = arg("--photos");
const templates = withJustifyMode(loadTemplateSet(resolve("templates", setName)), arg("--justify") || null);

const arts: Article[] = await tamilArticles(process.argv.includes("--no-images") ? "none" : photos && existsSync(photos) ? photos : "grey", sharp);
const eng = await LayoutEngine.launch();
const browser = await chromium.launch();
try {
  const t0 = templates[0]!;
  const plan = await autoPlan(eng, arts, templates, { sectionPages: t0.section_order, date: formatEditionDate(new Date("2026-11-24T00:00:00Z"), t0), masthead: arg("--masthead", t0.furniture.masthead) });
  for (const p of plan.pages) console.log(`p${p.doc.page.no}  ${p.fit.fill_pct}% full  body ${p.fit.body_px}px = ${pxToPt(p.fit.body_px, p.template).toFixed(2)} pt  holes ${p.fit.hole_pct}%  stories ${p.articles.length}${p.fit.overflow ? "  OVERFLOW" : ""}`);
  if (plan.unplaced.length) console.log("unplaced:", plan.unplaced_reasons);
  const pages = plan.pages.map((p) => ({ doc: p.fit.doc, template: p.template }));
  const all = await exportScreenPdf({ paper: "preview", date: "2026-11-24", pages, articles: arts, browser });
  writeFileSync(join(out, `${setName}.pdf`), all.edition.bytes);
  const one = pages.find((p) => p.doc.page.no === pageNo);
  if (one) {
    const pdf = join(out, `${setName}-p${pageNo}.pdf`);
    writeFileSync(pdf, (await exportScreenPdf({ paper: "preview", date: "2026-11-24", pages: [one], articles: arts, browser })).edition.bytes);
    execFileSync("pdftoppm", ["-r", "110", "-png", "-singlefile", pdf, pdf.replace(/\.pdf$/, "")]);
    writeFileSync(join(out, `${setName}-p${pageNo}.json`), JSON.stringify(one.doc));
  }
} finally { await eng.close(); await browser.close(); }
