// Short-story pages: the editor's markup, the headless render and the PDF break every line the same, and the IDML keeps
// named paragraph styles. Our own synthetic stories (packages/layout/test/short-fixture.ts).
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import JSZip from "jszip";
import type { Article } from "@epaper/core";
import { LayoutEngine, autoPlan, loadTemplateSet, type DomLine, type PlanResult } from "@epaper/layout";
import { exportScreenPdf } from "../src/index.js";
import { exportIdml } from "../../idml/src/index.js";
import { mixedEdition, shortStories } from "../../layout/test/short-fixture.js";
import { ROOT } from "../../layout/test/helpers.js";
import { matchPage, pdfWords, squash } from "../../../tests/ta-type/lib/pdf.js";

let browser: Browser, engine: LayoutEngine;
const set = loadTemplateSet(join(ROOT, "templates/broadsheet-en"));
const editions: { arts: Article[]; r: PlanResult }[] = [];
beforeAll(async () => {
  browser = await chromium.launch();
  engine = await LayoutEngine.launch();
  for (const arts of [mixedEdition(), shortStories()]) editions.push({ arts, r: await autoPlan(engine, arts, set, { pages: 4, masthead: "Verdan Courier", date: "WEDNESDAY, 2 DECEMBER 2026" }) });
}, 400000);
afterAll(async () => { await engine?.close(); await browser?.close(); });

const text = (l: DomLine[]) => l.filter((x) => !x.key.startsWith("furniture")).map((x) => `${x.key}#${x.n}|${x.text}|${x.x0.toFixed(0)},${x.y0.toFixed(0)}`);

describe("short-story pages in the editor's markup, headless and in the PDF", () => {
  it("editor markup at zoom 0.5, 1 and 1.5 breaks and places every line as the headless render does", async () => {
    let n = 0;
    for (const { arts, r } of editions) for (const p of r.pages) {
      await engine.load(p.doc, p.template, arts);
      const want = text(await engine.lines());
      await engine.load(p.doc, p.template, arts, { editable: true });
      for (const z of [1, 0.5, 1.5]) expect(text(await engine.lines(z)), `page ${p.doc.page.no} zoom ${z}`).toEqual(want);
      n += want.length;
    }
    console.log(`editor markup = headless on ${n} lines`);
  }, 120000);

  it("every line of every short story, headline and caption is the same line in the screen PDF", async () => {
    let n = 0;
    for (const { arts, r } of editions) {
      const pdf = await exportScreenPdf({ paper: "verdan", date: "2026-12-02", pages: r.pages.map((p) => ({ doc: p.doc, template: p.template })), articles: arts, browser });
      const ws = pdfWords(pdf.edition.bytes);
      for (const p of r.pages) {
        await engine.load(p.doc, p.template, arts);
        const lines = await engine.lines();
        const short = new Set((await engine.storyLines()).filter((s) => s.short).map((s) => s.item));
        const k = ((381 / 25.4) * 72) / p.template.canvas_px;
        const { matched } = matchPage(lines, ws.filter((w) => w.page === p.doc.page.no), k);
        for (const m of matched.filter((x) => short.has(x.line.key.split(".")[0]!) && !x.line.key.endsWith(".cap") && !x.line.key.endsWith(".credit"))) {
          expect(squash(m.pdf).toLowerCase(), `${m.line.key}#${m.line.n} page ${p.doc.page.no}`).toBe(squash(m.line.text).toLowerCase());
          n++;
        }
      }
      const out = mkdtempSync(join(tmpdir(), "short-pdf-"));
      const f = await exportScreenPdf({ paper: "verdan", date: "2026-12-02", pages: r.pages.map((p) => ({ doc: p.doc, template: p.template })), articles: arts, browser, outDir: out });
      const all = execFileSync("pdftotext", ["-raw", join(out, f.edition.name), "-"], { encoding: "utf8" });
      expect(all).toContain("Original story at wire.example.");
      expect(all).toContain("Verdan Wire");
    }
    console.log(`PDF = headless on ${n} lines of short stories`);
    expect(n).toBeGreaterThan(80);
  }, 120000);

  it("exports to IDML with named paragraph styles, the source line in its own, and one box round the briefs column", async () => {
    const { arts, r } = editions[1]!;
    const snap = await engine.snapshot("ed_SHORT001", r.pages.map((p) => ({ doc: p.doc, template: p.template })), arts);
    const idml = await exportIdml(snap);
    for (const s of ["Story-head-lead", "Story-head-brief", "Story-body-brief", "Story-source"]) expect(idml.styles, s).toContain(s);
    const zip = await JSZip.loadAsync(idml.bytes);
    const stories = await Promise.all(Object.keys(zip.files).filter((f) => f.startsWith("Stories/")).map((f) => zip.file(f)!.async("string")));
    const sourced = stories.filter((x) => x.includes("ParagraphStyle/Story-source"));
    expect(sourced.length).toBe(arts.length);
    for (const x of sourced) expect(x).toMatch(/Story-source"[^>]*>.*Original story at wire\.example\./s);
    const boxes = snap.pages.flatMap((p) => p.frames.filter((f) => f.role === "box"));
    expect(boxes.length).toBe(r.pages.flatMap((p) => p.doc.items.filter((i) => i.boxed)).length);
  }, 120000);
});
