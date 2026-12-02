import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import JSZip from "jszip";
import sharp from "sharp";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { ArticleSchema, type Article } from "@epaper/core";
import { LayoutEngine, autoPlan, loadTemplateSet } from "@epaper/layout";
import { exportPressPdf, exportScreenPdf, findIcc, loadPrintProfile, preflightPage, type EditionPage } from "../src/index.js";
import { neutralCmyk, rewriteOps } from "../src/press/rewrite.js";
import { parseContent, writeContent } from "../src/press/stream.js";
import { wordsKept } from "../src/press/preflight.js";
import { hiddenWords, samePlaces, wordPositions } from "../src/press/compare.js";
import { showcase } from "../../layout/test/finish-fixture.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
// a copy of Ghostscript and the newsprint profile unpacked without root, on a machine that has neither installed
if (!process.env.GS_BIN && existsSync(join(homedir(), "gs/gs.sh"))) process.env.GS_BIN = join(homedir(), "gs/gs.sh");
if (!process.env.PRINT_ICC_DIR && existsSync(join(homedir(), "gs/icc"))) process.env.PRINT_ICC_DIR = join(homedir(), "gs/icc");
const profile = loadPrintProfile();
const ready = (() => {
  try { execFileSync(process.env.GS_BIN || "gs", ["--version"], { stdio: "ignore" }); findIcc(profile); return true; } catch { return false; }
})();
const words = (file: string) => execFileSync("pdftotext", ["-raw", file, "-"], { encoding: "utf8" }).normalize("NFC").split(/\s+/).filter(Boolean).sort();

describe("print colour rules", () => {
  it("greys go to the black plate, real colours do not", () => {
    expect(neutralCmyk(0.0784, 0.0784, 0.0784, profile)).toEqual([0, 0, 0, 1]);
    expect(neutralCmyk(1, 1, 1, profile)).toEqual([0, 0, 0, 0]);
    expect(neutralCmyk(0.5, 0.5, 0.5, profile)).toEqual([0, 0, 0, 0.5]);
    expect(neutralCmyk(0.7569, 0.0706, 0.1216, profile)).toBeNull();
  });
  it("black overprints, white knocks out, and the rest of the stream is untouched", () => {
    const src = "q\n0 0 0 rg\nBT\n/F1 9 Tf\n(a \\) b) Tj\nET\n1 1 1 rg\n/Span<</ActualText (fi) >> BDC\n<0856> Tj\nEMC\nQ\n";
    const out = writeContent(rewriteOps(parseContent(src), profile, { black: 0, grey: 0, white: 0, colour: 0 }));
    expect(out).toContain("0 0 0 1 k\n/EPop10 gs");
    expect(out).toContain("0 0 0 0 k\n/EPop00 gs");
    expect(out).toContain("(a \\) b) Tj");
    expect(out).toContain("/Span <</ActualText (fi) >> BDC");
  });
  it("counts lost words", () => {
    expect(wordsKept("a b c d", "d c b a")).toBe(1);
    expect(wordsKept("a b c d", "a b")).toBe(0.5);
  });
});

describe.skipIf(!ready)("press PDF (needs Ghostscript and the newsprint profile)", () => {
  let browser: Browser, engine: LayoutEngine;
  const tmp = mkdtempSync(join(tmpdir(), "press-t-"));
  const picture = async (w: number, h: number) => {
    // a dark, saturated photo: the hardest case for the total ink limit
    const raw = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([(x * 255 / w) | 0, (y * 90 / h) | 0, ((x + y) % 60) | 0], (y * w + x) * 3);
    return `data:image/jpeg;base64,${(await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 80 }).toBuffer()).toString("base64")}`;
  };
  const plan = async (articles: Article[], set: string, pages: number) =>
    (await autoPlan(engine, articles, loadTemplateSet(join(ROOT, "templates", set)), { pages, date: "MONDAY, 23 NOVEMBER 2026" })).pages.map((p) => ({ doc: p.doc, template: p.template })) as EditionPage[];
  const english = (src: string) => (JSON.parse(readFileSync(join(ROOT, "fixtures/english-15.json"), "utf8")) as { articles: unknown[] }).articles
    .map((a) => ArticleSchema.parse(a)).map((a) => ({ ...a, images: a.images.map((i) => ({ ...i, src })) }));
  beforeAll(async () => { browser = await chromium.launch(); engine = await LayoutEngine.launch(); }, 60000);
  afterAll(async () => { await engine.close(); await browser.close(); });

  it("4-page English edition: every rule passes, one file per page, same words as the screen PDF, under 60 s", async () => {
    const articles = english(await picture(3600, 2400));
    const pages = await plan(articles, "broadsheet-en", 4);
    const r = await exportPressPdf({ paper: "gazette", date: "2026-11-23", pages, articles, browser, outDir: tmp });
    for (const p of r.preflight.pages) expect(p.rules.filter((x) => !x.pass), `page ${p.page}`).toEqual([]);
    expect(r.preflight.edition_problems).toEqual([]);
    expect(r.pass).toBe(true);
    expect(r.pages.map((f) => f.name)).toEqual([1, 2, 3, 4].map((n) => `gazette_2026-11-23_P0${n}.pdf`));
    expect(Object.keys((await JSZip.loadAsync(r.zip.bytes)).files)).toEqual(r.pages.map((f) => f.name));
    expect((await PDFDocument.load(r.report.bytes)).getPageCount()).toBe(1);
    expect(Math.max(...r.preflight.pages.map((p) => p.max_ink_pct!))).toBeLessThanOrEqual(221);
    expect(r.elapsed_ms).toBeLessThan(60_000);
    const screen = await exportScreenPdf({ paper: "gazette", date: "2026-11-23", pages, articles, browser, outDir: tmp });
    expect(words(join(tmp, r.edition.name))).toEqual(words(join(tmp, screen.edition.name)));
  }, 180000);

  it("a small photo is flagged and the edition is not press-ready", async () => {
    const articles = english(await picture(300, 200));
    const pages = await plan(articles, "broadsheet-en", 1);
    const r = await exportPressPdf({ paper: "gazette", date: "2026-11-23", pages, articles, browser });
    expect(r.pass).toBe(false);
    const images = r.preflight.pages[0]!.rules.find((x) => x.id === "images")!;
    expect(images.pass).toBe(false);
    expect(r.preflight.pages[0]!.min_ppi).toBeLessThan(150);
  }, 180000);

  it("Tamil page: passes, and every word is still selectable", async () => {
    const ta = JSON.parse(readFileSync(join(ROOT, "fixtures/demo-site-ta/articles.ta.json"), "utf8")) as { articles: any[] };
    const src = await picture(3600, 2400);
    const base = english(src)[0]!;
    const articles = ta.articles.slice(0, 8).map((a, i) => ArticleSchema.parse({
      ...base, id: `art_01JD01EPAPERTHENPOTH${String(i).padStart(6, "0")}`, external_id: a.id, lang: "ta", script: "Taml", headline: a.headline, subhead: a.standfirst, kicker: undefined,
      byline: a.byline, dateline: a.dateline, body: (a.body as string[]).map((text) => ({ t: "p", text })), images: [{ ...base.images[0]!, asset_id: `ast_01JD01EPAPERTHENPOTH${String(i).padStart(6, "0")}`, src, caption: a.caption }],
    }));
    const pages = await plan(articles, "broadsheet-ta", 1);
    const r = await exportPressPdf({ paper: "thenpothigai", date: "2026-11-24", pages, articles, browser, outDir: tmp });
    expect(r.preflight.pages[0]!.rules.filter((x) => !x.pass)).toEqual([]);
    const screen = await exportScreenPdf({ paper: "thenpothigai", date: "2026-11-24", pages, articles, browser, outDir: tmp });
    expect(words(join(tmp, r.pages[0]!.name))).toEqual(words(join(tmp, screen.edition.name)));
  }, 180000);

  it("cut-out photo: a stencil mask, no soft mask, and the text that wraps round it can still be seen", async () => {
    const sc = showcase();
    const o = { paper: "finish", date: "2026-11-27", pages: [{ doc: sc.doc, template: sc.template }], articles: sc.articles, browser, outDir: tmp };
    const r = await exportPressPdf(o);
    const screen = await exportScreenPdf(o);
    const rules = r.preflight.pages[0]!.rules;
    expect(rules.find((x) => x.id === "transparency")!.pass).toBe(true);
    expect(rules.filter((x) => !x.pass).map((x) => x.id)).toEqual(["images"]); // the fixture's pictures are tiny on purpose
    const print = join(tmp, r.edition.name), shown = join(tmp, screen.edition.name);
    expect(execFileSync("pdfimages", ["-list", print], { encoding: "utf8" })).toMatch(/\bmask\b/);
    const words = await wordPositions(shown, 1);
    expect(samePlaces(words, await wordPositions(print, 1)).moved).toBe(0);
    expect(await hiddenWords(shown, print, 1, words, tmp, findIcc(profile).path)).toEqual([]);
  }, 180000);

  it("preflight fails a screen (RGB) page and says which rules", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([1080, 1638.425]).drawText("not for press", { x: 50, y: 50, size: 12, font, color: rgb(0.08, 0.08, 0.08) });
    const bytes = Buffer.from(await doc.save({ useObjectStreams: false }));
    const file = join(tmp, "bad.pdf");
    (await import("node:fs")).writeFileSync(file, bytes);
    const r = await preflightPage({ file, page: 1, single: true, w_mm: 381, h_mm: 578, profile, icc_sha256: profile.icc.sha256 }, bytes);
    expect(r.pass).toBe(false);
    const failed = r.rules.filter((x) => !x.pass).map((x) => x.id);
    expect(failed).toEqual(expect.arrayContaining(["standard", "colour", "black", "fonts"]));
  }, 120000);
});
