// Auto-plan of the 40 Tamil fixture articles on the three broadsheet profiles, with a picture wherever the feed has one:
// 8 pages (one per section), every page 85-100 % full, body at least 8.5 pt (target 9 pt), nothing lost.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Article } from "@epaper/core";
import { LayoutEngine, pxToPt, type PlanResult } from "../../packages/layout/dist/index.js";
import { SECTIONS, tamilArticles } from "./lib/tamil.js";
import { PROFILES, planProfile, profile } from "./lib/profiles.js";

let eng: LayoutEngine, arts: Article[];
const plans = new Map<string, PlanResult>();
const pt = (p: PlanResult["pages"][number]) => pxToPt(p.fit.body_px, p.template);

beforeAll(async () => {
  eng = await LayoutEngine.launch();
  arts = await tamilArticles("grey");
}, 120_000);
afterAll(async () => { await eng?.close(); });

describe("the three profiles", () => {
  it("are 8 columns on a 330 x 526 mm page with the measured grid, body and leading", () => {
    const want = { "ta-broadsheet-standard": [37.7, 2.5, 9.75, "word"], "ta-broadsheet-oblique-letterspaced": [37.8, 2.4, 9.65, "inter-character"], "ta-broadsheet-ruled": [37.6, 2.8, 9.8, "word"] } as const;
    for (const name of PROFILES) {
      const [col, gutter, leading, justify] = want[name];
      for (const t of profile(name)) {
        const mm = t.size.w_mm / t.canvas_px;
        expect([t.columns, t.size.w_mm, t.size.h_mm]).toEqual([8, 330, 526]);
        expect(((t.canvas_px - t.pad.left - t.pad.right - 7 * t.gap.col_px) / 8) * mm).toBeCloseTo(col, 1);
        expect(t.gap.col_px * mm).toBeCloseTo(gutter, 2);
        expect(t.body.col_gap_px).toBe(t.gap.col_px);
        expect(pxToPt(t.body.start_px, t)).toBeCloseTo(9, 2);
        expect(pxToPt(t.body.min_px, t)).toBeGreaterThanOrEqual(8.5);
        expect(9 * t.body.line_height).toBeCloseTo(leading, 2);
        expect(t.body.justify_mode).toBe(justify);
        expect(t.body.breaks).toBe("tamil");
      }
    }
  });
});

for (const name of PROFILES) {
  describe(name, () => {
    beforeAll(async () => {
      const r = await planProfile(eng, name, arts);
      plans.set(name, r);
      console.log(`${name}: ${r.pages.map((p) => `p${p.doc.page.no} ${p.fit.fill_pct}% ${pt(p).toFixed(2)}pt holes ${p.fit.hole_pct}%`).join(" | ")} | ${r.elapsed_ms} ms`);
    }, 400_000);
    it("places all 40 articles on 8 pages, one section per page", () => {
      const r = plans.get(name)!;
      expect(r.unplaced).toEqual([]);
      expect(r.pages).toHaveLength(8);
      r.pages.forEach((p, i) => expect(new Set(p.articles.map((id) => arts.find((a) => a.id === id)!.section))).toEqual(new Set([SECTIONS[i]!])));
      expect(r.pages.flatMap((p) => p.articles)).toHaveLength(40);
    });
    it("every page is 85-100 % full with body text of at least 8.5 pt, mostly the 9 pt target", () => {
      const r = plans.get(name)!;
      for (const p of r.pages) {
        expect(p.fit.overflow, `page ${p.doc.page.no}`).toBe(false);
        expect(p.fit.fill_pct, `page ${p.doc.page.no}`).toBeGreaterThanOrEqual(85);
        expect(p.fit.fill_pct, `page ${p.doc.page.no}`).toBeLessThanOrEqual(100);
        expect(pt(p), `page ${p.doc.page.no}`).toBeGreaterThanOrEqual(8.5);
        expect(pt(p), `page ${p.doc.page.no}`).toBeLessThanOrEqual(10.01);
      }
      expect(r.pages.filter((p) => Math.abs(pt(p) - 9) < 0.05).length).toBeGreaterThanOrEqual(5);
    });
    it("re-measuring a planned page keeps its size and fill (editor and server re-fits do not undo the plan)", async () => {
      for (const p of plans.get(name)!.pages.slice(0, 4)) {
        const again = await eng.fit(p.fit.doc, p.template, arts);
        expect(again.body_px, `page ${p.doc.page.no}`).toBeCloseTo(p.fit.body_px, 2);
        expect(again.fill_pct).toBe(p.fit.fill_pct);
      }
    }, 120_000);
    it("every headline is copy-fitted: inside its level's limits and, unless reported, within its line count", async () => {
      for (const p of plans.get(name)!.pages) {
        await eng.load(p.fit.doc, p.template, arts);
        const heads = eng.lastTypeset!.heads;
        expect(heads.length).toBe(p.fit.doc.items.filter((i) => i.text?.head).length);
        for (const h of heads) {
          const l = p.template.headline_fit![h.level as "lead"];
          const px = (v: number) => (v * p.template.canvas_px * 25.4) / (72 * p.template.size.w_mm);
          const hs = p.fit.doc.items.find((i) => i.id === h.item)!.hs ?? 1;
          expect(h.px, `${h.item} ${h.level}`).toBeGreaterThanOrEqual(px(l.min_pt) - 0.05);
          expect(h.px, `${h.item} ${h.level}`).toBeLessThanOrEqual(Math.max(px(l.min_pt), px(l.max_pt) * hs) + 0.05);
          expect(h.broken, `${h.item}: no headline word is broken`).toBe(false);
          if (!h.over) expect(h.lines).toBeLessThanOrEqual(Math.max(...l.lines));
          else expect(h.level, "only the smallest level may run to more lines").toBe("brief");
        }
      }
    }, 120_000);
  });
}
