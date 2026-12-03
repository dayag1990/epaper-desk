// Short-story layout: the owner's rules, measured on real renders of our own synthetic stories.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PageDocSchema, syncJumps, type Article } from "@epaper/core";
import {
  LayoutEngine, autoPlan, cellsOf, checkShortStories, editionLabel, groupLanes, isSourcePara, labelsOf, layoutFamily, pageLabel, readableLabel, renderPage,
  shortColumns, storyWords, usesShortLayout, type PlanResult, type StoryMeasure,
} from "../src/index.js";
import { englishArticles, tplSet, ROOT } from "./helpers.js";
import { longStories, mixedEdition, shortStories } from "./short-fixture.js";

const SOURCE = "Verdan Wire. Original story at wire.example.";

describe("the small rules", () => {
  it("counts a story's own words, not the source line", () => {
    expect(isSourcePara(SOURCE)).toBe(true);
    expect(isSourcePara("By R. Quill. Verdan Review, CC BY 3.0. Original story at review.example.")).toBe(true);
    expect(isSourcePara("The original story at the museum is a long one.")).toBe(false);
    expect(storyWords(["one two three", SOURCE])).toBe(3);
  });
  it("one column up to 40 words, at most two above, and never two in a narrow block", () => {
    expect(shortColumns(40, 8, 5)).toBe(1);
    expect(shortColumns(41, 8, 5)).toBe(2);
    expect(shortColumns(55, 2, 2)).toBe(1);
  });
  it("groups consecutive stories with one key into one cell and its lanes", () => {
    expect(cellsOf([{}, { group: "a" }, { group: "a" }, {}, { group: "a" }]).map((c) => c.items)).toEqual([[0], [1, 2], [3], [4]]);
    expect(groupLanes([{ lane: 0 }, { lane: 1 }, { lane: 1 }], 8)).toEqual([[0], [1, 2]]);
    expect(groupLanes([{ lane: 0 }, { lane: 3 }], 2)).toEqual([[0, 1]]);
  });
  it("section labels come from the feed's categories, readable, without language names or filler", () => {
    expect(readableLabel("english")).toBeNull();
    expect(readableLabel("Feature")).toBeNull();
    expect(readableLabel("news")).toBeNull();
    expect(readableLabel("antigua and barbuda")).toBe("Antigua and Barbuda");
    expect(labelsOf({ section: "english", tags: ["English", "Feature", "Health"], url: "https://x.example/2026/11/a" })).toEqual(["Health"]);
    expect(labelsOf({ section: "news", tags: [], url: "https://x.example/world-news/a" })).toEqual(["World"]);
    expect(labelsOf({ section: "news", tags: [], url: "https://x.example/a" })).toEqual([]);
    const s = { section: "harbour", tags: ["Harbour", "Education"], url: "https://x.example/a" };
    expect(pageLabel([s], null, false)).toBe("Harbour");
    expect(pageLabel([s], "Harbour", false)).toBe("Education");
    expect(pageLabel([{ ...s, tags: [] }], "Harbour", false)).toBe("Harbour"); // no alternative
    expect(pageLabel([{ section: "news", tags: [], url: "https://x.example/a" }], null, false)).toBe("News");
  });
  it("prints the edition's name, not the importer's own", () => {
    expect(editionLabel("Import 12-02 23:16:52.557")).toBe("");
    expect(editionLabel("City edition")).toBe("CITY EDITION");
  });
  it("is used only for a template that asks for it, with short stories and no placing hints", () => {
    expect(usesShortLayout(mixedEdition(), tplSet("broadsheet-en"), {})).toBe(true);
    expect(usesShortLayout(longStories(), tplSet("broadsheet-en"), {})).toBe(false);
    expect(usesShortLayout(englishArticles(), tplSet("broadsheet-en"), {})).toBe(false);
    for (const set of ["broadsheet-ta", "broadsheet-pa", "tabloid-en"]) expect(usesShortLayout(mixedEdition(), tplSet(set), {}), set).toBe(false);
    expect(usesShortLayout(mixedEdition().map((a) => ({ ...a, layout_hint: { page: "Main", slot: "story_col_span-4-1", span: 4, order: 1 } })), tplSet("broadsheet-en"), {})).toBe(false);
  });
});

interface Planned { name: string; arts: Article[]; r: PlanResult; stories: StoryMeasure[][]; asked: number }
let eng: LayoutEngine;
const plans: Planned[] = [];
beforeAll(async () => {
  eng = await LayoutEngine.launch();
  for (const [name, arts] of [["mixed", mixedEdition()], ["short only", shortStories()]] as const) {
    const r = await autoPlan(eng, arts, tplSet("broadsheet-en"), { pages: 4, masthead: "Verdan Courier", edition: "City edition", date: "WEDNESDAY, 2 DECEMBER 2026" });
    const stories: StoryMeasure[][] = [];
    for (const p of r.pages) { await eng.load(p.doc, p.template, arts); stories.push(await eng.storyLines()); }
    plans.push({ name, arts, r, stories, asked: 4 });
    console.log(`${name}: ${r.pages.length} pages in ${r.elapsed_ms} ms: ${r.pages.map((p) => `${p.doc.page.layout} ${p.fit.fill_pct}% ${p.fit.body_px}px holes ${p.fit.hole_pct}%`).join(" | ")}`);
  }
}, 400000);
afterAll(async () => { await eng?.close(); });

describe.each([0, 1])("planned edition %i", (k) => {
  const P = () => plans[k]!;
  it("places every story, on no more pages than asked, each 85 to 100% full", () => {
    expect(P().r.unplaced).toEqual([]);
    expect(P().r.pages.length).toBeLessThanOrEqual(P().asked);
    expect(P().r.pages.flatMap((p) => p.articles).sort()).toEqual(P().arts.map((a) => a.id).sort());
    for (const p of P().r.pages) {
      expect(p.fit.fill_pct).toBeGreaterThanOrEqual(85);
      expect(p.fit.fill_pct).toBeLessThanOrEqual(100);
      expect(p.fit.hole_pct!).toBeLessThanOrEqual(8);
      expect(p.fit.body_px).toBeGreaterThanOrEqual(p.template.body.min_px);
      expect(PageDocSchema.safeParse(p.doc).success).toBe(true);
    }
  });
  it("every line of every story under 60 words has five words or more (last lines apart) and no gap over 1 em", () => {
    let n = 0;
    for (const st of P().stories) {
      const c = checkShortStories(st);
      expect(c.problems).toEqual([]);
      expect(c.widestGapEm).toBeLessThanOrEqual(1);
      n += c.shortLines;
    }
    expect(n).toBeGreaterThan(5); // there really were lines to measure
  });
  it("never splits a short story into slivers: one column, two only over 40 words", () => {
    for (const [i, st] of P().stories.entries()) for (const s of st.filter((x) => x.short)) {
      const words = storyWords(P().r.pages[i]!.doc.items.find((it) => it.id === s.item)!.text!.body);
      expect(s.usedCols, s.item).toBeLessThanOrEqual(words > 40 ? 2 : 1);
    }
  });
  it("sets briefs in groups, one photo on the biggest, no box round a single story", async () => {
    let groups = 0;
    for (const p of P().r.pages) {
      const briefs = p.doc.items.filter((i) => i.rank === "brief");
      expect(briefs.every((i) => !!i.group)).toBe(true);
      expect(p.doc.items.some((i) => i.block === "brief")).toBe(false);
      for (const g of new Set(briefs.map((i) => i.group!))) {
        groups++;
        const members = briefs.filter((i) => i.group === g);
        const pictured = members.filter((i) => i.image);
        expect(pictured.length).toBeLessThanOrEqual(1);
        if (pictured[0]) expect(storyWords(pictured[0].text!.body)).toBe(Math.max(...members.map((i) => storyWords(i.text!.body))));
        expect(members.slice(1).some((i) => i.boxed)).toBe(false);
      }
      const snap = (await eng.snapshot("ed_SHORT001", [{ doc: p.doc, template: p.template }], P().arts)).pages[0]!;
      const boxes = snap.frames.filter((f) => f.role === "box");
      expect(boxes.length).toBe(p.doc.items.filter((i) => i.boxed).length);
      expect(boxes.every((f) => f.id.endsWith(".box_group"))).toBe(true);
    }
    expect(groups).toBeGreaterThan(0);
  });
  it("steps headlines down by rank; the lead's never over two lines nor taller than its text", () => {
    for (const st of P().stories) {
      const of = (r: string) => st.filter((s) => s.rank === r);
      expect(of("lead")).toHaveLength(1);
      const lead = of("lead")[0]!;
      expect(lead.headLines).toBeLessThanOrEqual(2);
      expect(lead.headLines >= 3 && lead.bodyLines <= 2).toBe(false);
      for (const s of of("second")) { expect(s.headPx).toBeLessThan(lead.headPx); expect(s.headLines).toBeLessThanOrEqual(3); }
      const smallest = Math.min(lead.headPx, ...of("second").map((s) => s.headPx));
      for (const s of of("brief")) expect(s.headPx).toBeLessThan(smallest);
    }
  });
  it("never gives two pages in a row the same shape or the same section label", () => {
    const pages = P().r.pages;
    for (let i = 1; i < pages.length; i++) {
      expect(layoutFamily(pages[i]!.doc.page.layout!)).not.toBe(layoutFamily(pages[i - 1]!.doc.page.layout!));
      if (i > 1) expect(pages[i]!.doc.furniture!.strip[0]).not.toBe(pages[i - 1]!.doc.furniture!.strip[0]);
      expect(pages[i]!.doc.furniture!.strip[0]!.toLowerCase()).not.toMatch(/^(news|english|feature)$/);
    }
  });
  it("prints a masthead bar of real values only, and the credit of every story and photo", () => {
    const n = P().r.pages.length;
    expect(P().r.pages[0]!.doc.furniture!.strip).toEqual(["CITY EDITION", "WEDNESDAY, 2 DECEMBER 2026", `${n} ${n === 1 ? "PAGE" : "PAGES"}`]);
    for (const p of P().r.pages) {
      const html = renderPage(p.doc, p.template, P().arts).html;
      expect(html).not.toMatch(/PRICE|EDITION · DEMO/);
      for (const it of p.doc.items) {
        expect(html).toContain(`<p class="src">${it.text!.body.at(-1)!.replace(/&/g, "&amp;")}</p>`);
        if (it.image) expect(html).toContain(`class="cap" data-asset="${it.image.asset_id}"`);
      }
    }
  });
  it("is stable: fitting a stored page again keeps its text size and fill", async () => {
    for (const p of P().r.pages) {
      const again = await eng.fit(p.doc, p.template, P().arts);
      expect(again.fill_pct).toBe(p.fit.fill_pct);
      expect(again.doc.page.body_pt).toBeCloseTo(p.doc.page.body_pt, 3);
    }
  });
});

describe("page count", () => {
  it("a feed of only short stories takes fewer pages than asked", () => {
    expect(plans[1]!.r.pages.length).toBeLessThan(plans[1]!.asked);
    for (const p of plans[1]!.r.pages) expect(p.doc.items.find((i) => i.rank === "lead")!.image).toBeTruthy();
  });
  it("the front page's count follows pages that are taken away", () => {
    const docs = plans[0]!.r.pages.map((p) => p.doc);
    expect(syncJumps(docs)).toBe(docs);
    expect(syncJumps(docs.slice(0, 1))[0]!.furniture!.strip[2]).toBe("1 PAGE");
    const old = JSON.parse(readFileSync(join(ROOT, "packages/layout/test/golden/main-pages.json"), "utf8")).map((d: unknown) => PageDocSchema.parse(d));
    expect(syncJumps(old)).toBe(old);
  });
});
