import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LayoutEngine, assignPages, planTyped, renderPage, type PlanResult } from "../src/index.js";
import { tplSet } from "./helpers.js";
import { summaries, typedArticles } from "./typed-fixture.js";

const set = tplSet("broadsheet-en");
const arts = typedArticles();
let engine: LayoutEngine, plan: PlanResult;
beforeAll(async () => {
  engine = await LayoutEngine.launch();
  plan = await planTyped(engine, arts, set, { pages: 4, masthead: "The Test Herald", date: "THURSDAY, 3 DECEMBER 2026" });
}, 600000);
afterAll(async () => { await engine.close(); });

describe("typed newspaper pages", () => {
  it("chooses a type per page, front first, never the same type twice in a row", () => {
    const types = plan.pages.map((p) => p.doc.page.type);
    expect(types[0]).toBe("front");
    types.forEach((t, i) => { expect(t).toBeDefined(); if (i) expect(t).not.toBe(types[i - 1]); });
    expect(types).toContain("feature");
  });
  it("fills every page 85-100 % without overflow and loses no story", () => {
    for (const p of plan.pages) { expect(p.fit.overflow, `page ${p.doc.page.no}`).toBe(false); expect(p.fit.fill_pct, `page ${p.doc.page.no}`).toBeGreaterThanOrEqual(85); }
    const placed = plan.pages.flatMap((p) => p.articles);
    expect(plan.unplaced).toEqual([]);
    expect([...placed].sort()).toEqual(arts.map((a) => a.id).sort());
  });
  it("keeps the per-page limits: one pull quote, one panel or boxed brief, drop cap only on a front or feature lead, one cut-out", () => {
    for (const p of plan.pages) {
      const it_ = p.doc.items;
      expect(it_.filter((i) => i.block === "quote").length).toBeLessThanOrEqual(1);
      expect(it_.filter((i) => i.block === "panel" || i.block === "brief").length).toBeLessThanOrEqual(1);
      expect(it_.filter((i) => i.image?.cutout).length).toBeLessThanOrEqual(1);
      for (const i of it_.filter((x) => x.dropcap)) { expect(i.rank).toBe("lead"); expect(["front", "feature"]).toContain(p.doc.page.type); }
      expect(it_.every((i) => !i.image || !!i.image.asset_id)).toBe(true);
    }
  });
  it("has a front with a dominant lead, headlines of different sizes and lengths, a briefs column, ears and teasers; advertisements are real text", async () => {
    const front = plan.pages[0]!;
    expect(front.doc.items.filter((i) => i.rank === "lead")).toHaveLength(1);
    expect(front.doc.items.filter((i) => i.stack === "rail" && i.rank === "brief").length).toBeGreaterThanOrEqual(2);
    expect(front.doc.furniture!.teasers!.length).toBeGreaterThanOrEqual(2);
    expect(front.doc.furniture!.ears).toHaveLength(2);
    const lineCounts = new Set<number>();
    for (const p of plan.pages) {
      await engine.load(p.doc, p.template, arts);
      const lines = await engine.lines();
      for (const i of p.doc.items.filter((x) => x.kind === "story" && x.block !== "quote")) lineCounts.add(lines.filter((l) => l.key === `${i.id}.head`).length);
    }
    expect([...lineCounts]).toEqual(expect.arrayContaining([1, 2, 3]));
    const ads = plan.pages.flatMap((p) => p.doc.items.filter((i) => i.kind === "ad"));
    expect(ads.length).toBeGreaterThan(0);
    expect(ads.every((a) => !!a.text?.head && !a.image)).toBe(true);
  }, 120000);
  it("the editor breaks every line as the print render does, at any zoom, and a re-fit changes nothing", async () => {
    for (const p of plan.pages) {
      await engine.load(p.doc, p.template, arts);
      const print = await engine.lines(1);
      await engine.load(p.doc, p.template, arts, { editable: true });
      const edit = await engine.lines(0.43);
      const key = (l: (typeof print)[number]) => `${l.key}#${l.n} ${l.text}`;
      expect(edit.filter((l) => l.text).map(key)).toEqual(print.map(key));
      const again = await engine.fit(p.doc, p.template, arts);
      expect(again.doc.page.body_pt).toBe(p.doc.page.body_pt);
      expect(again.overflow).toBe(false);
    }
  }, 120000);
  it("mirrors the header band on odd and even pages and prints the paper's name in it", () => {
    for (const p of plan.pages.slice(1)) {
      const html = renderPage(p.doc, p.template, arts).html;
      expect(html).toContain(` pt pt-${p.doc.page.type} ${p.doc.page.no % 2 ? "odd" : "even"}`);
      expect(html).toContain(`<b class="pname" data-noedit="1">The Test Herald</b>`);
    }
  });
  it("leaves a page without a type exactly as it was", () => {
    const p = plan.pages[1]!;
    const { type: _t, ...page } = p.doc.page;
    const html = renderPage({ ...p.doc, page }, p.template, arts).html;
    expect(html).not.toMatch(/ pt |pname|class="stack/);
  });
  it("treats an imported story marked summary-only as a brief whatever its length", () => {
    const marked = arts.map((a, i) => (i % 3 === 0 ? { ...a, summary_only: true } : a));
    for (const s of assignPages(marked, 4)) expect([...s.stories, ...(s.lead ? [s.lead] : [])].some((a) => a.summary_only)).toBe(false);
  });
  it("puts summary-only stories into briefs strips, never into full story slots (imports)", async () => {
    const mixed = [...arts.slice(0, 8), ...summaries(8)];
    const specs = assignPages(mixed, 3);
    for (const s of specs) {
      expect([...s.stories, ...(s.lead ? [s.lead] : [])].some((a) => a.id.startsWith("art_SUM"))).toBe(false);
    }
    expect(specs.flatMap((s) => s.briefs).filter((a) => a.id.startsWith("art_SUM"))).toHaveLength(8);
    const r = await planTyped(engine, mixed, set, { pages: 3, masthead: "The Test Herald" });
    for (const p of r.pages) for (const i of p.doc.items.filter((x) => x.article_id?.startsWith("art_SUM"))) { expect(i.rank).toBe("brief"); expect(i.image).toBeUndefined(); }
    expect(r.pages.every((p) => !p.fit.overflow)).toBe(true);
  }, 600000);
});
