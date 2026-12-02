import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { LayoutEngine, planTyped, type PlanResult } from "@epaper/layout";
import { exportScreenPdf } from "../src/index.js";
import { tplSet } from "../../layout/test/helpers.js";
import { typedArticles } from "../../layout/test/typed-fixture.js";

const tmp = mkdtempSync(join(tmpdir(), "typed-pdf-"));
const arts = typedArticles();
let browser: Browser, engine: LayoutEngine, plan: PlanResult;
beforeAll(async () => {
  browser = await chromium.launch();
  engine = await LayoutEngine.launch();
  plan = await planTyped(engine, arts, tplSet("broadsheet-en"), { pages: 4, masthead: "The Test Herald" });
}, 600000);
afterAll(async () => { await engine.close(); await browser.close(); });

describe("typed pages in the screen PDF", () => {
  it("body lines of every page start in the PDF where the editor puts them (to 2 px)", async () => {
    for (const p of plan.pages) {
      await engine.load(p.doc, p.template, arts, { editable: true });
      const dom = (await engine.lines()).filter((l) => /\.body\.\d+$/.test(l.key) && !l.key.startsWith(`it_p${p.doc.page.no}ad`));
      const one = await exportScreenPdf({ paper: `p${p.doc.page.no}`, date: "2026-12-03", pages: [{ doc: p.doc, template: p.template }], articles: arts, browser, outDir: tmp });
      const xml = execFileSync("pdftotext", ["-bbox-layout", join(tmp, one.edition.name), "-"], { encoding: "utf8", maxBuffer: 1 << 26 });
      const k = p.template.canvas_px / ((p.doc.page.w_mm / 25.4) * 72);
      const words = [...xml.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="[\d.]+" yMax="[\d.]+">([^<]*)<\/word>/g)].map((m) => ({ x: +m[1]! * k, y: +m[2]! * k, t: m[3]!.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&") }));
      let matched = 0, worst = 0, tried = 0;
      for (const l of dom) {
        if (!/^[A-Za-z]{3,}$/.test(l.first)) continue;
        tried++;
        const w = words.filter((q) => q.t === l.first && Math.abs(q.y - l.y0) < 9 && Math.abs(q.x - l.x0) < 120).sort((a, b) => Math.abs(a.x - l.x0) - Math.abs(b.x - l.x0))[0];
        if (!w) continue;
        matched++; worst = Math.max(worst, Math.abs(w.x - l.x0));
      }
      console.log(`typed page ${p.doc.page.no} (${p.doc.page.type}): ${matched}/${tried} body lines matched in the PDF, worst x difference ${worst.toFixed(2)} px`);
      expect(matched).toBeGreaterThanOrEqual(tried * 0.97);
      expect(worst).toBeLessThanOrEqual(2);
    }
  }, 300000);
  it("prints ears, teasers, header band, pull quote and advertisement as real text", async () => {
    const r = await exportScreenPdf({ paper: "typed", date: "2026-12-03", pages: plan.pages.map((p) => ({ doc: p.doc, template: p.template })), articles: arts, browser, outDir: tmp });
    const text = execFileSync("pdftotext", ["-raw", join(tmp, r.edition.name), "-"], { encoding: "utf8", maxBuffer: 1 << 26 }).replace(/\s+/g, " ").toLowerCase();
    for (const s of ["pages today", "in brief", "your notice here", "the test herald", "page 2", "page 3", "page 4"]) expect(text, s).toContain(s);
    expect(text.replace(/ /g, "")).toContain("advertisement"); // the label is letter-spaced, so the PDF text layer reads it spaced out
  }, 120000);
});
