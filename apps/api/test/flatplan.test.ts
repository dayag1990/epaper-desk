import { describe, expect, it } from "vitest";
import { flatplan, wordCount } from "../src/lib/flatplan.js";

const page = (no: number, over = false) => ({
  id: `p${no}`, no, rev: 1, status: "draft", fit_pct: over ? 106 : 92, updated_at: new Date("2026-12-02T10:00:00Z"),
  fit_report: { overflow: over, overflow_pct: over ? 6 : 0 },
  doc: { items: [{ id: "it_1", kind: "story", article_id: `art_${no}`, cols: 3 }, { id: "it_ad", kind: "ad" }] },
  snapshot: { pages: [{ w: 300, h: 450, frames: [{ item: "it_1", role: "head", x: 10, y: 50, w: 100, h: 12 }, { item: "it_1", role: "body", x: 10, y: 66, w: 100, h: 84, overset: over }] }] },
});
const art = (id: string, section: string) => ({ id, headline: `Head ${id}`, section, source_id: "s1", data: { body: [{ text: "one two three" }, { text: "four" }] } });

describe("flatplan", () => {
  const articles = [art("art_1", "news"), art("art_2", "sport"), art("art_9", "news")];
  it("gives each page its section, stories with depth and fit, and the stories still waiting", () => {
    const r = flatplan([page(1), page(2, true)], articles, new Map([["s1", "Wire"]]), [{ no: 1, id: "ep1", created_at: new Date("2026-12-02T09:00:00Z") }]);
    expect(r.pages.map((p) => [p.section, p.overset])).toEqual([["Front", false], ["Sport", true]]);
    expect(r.pages[0]!.stories).toEqual([{ id: "it_1", headline: "Head art_1", cols: 3, depth_mm: 100, over: false }]);
    expect(r.pages[0]!.thumb).toEqual({ url: "/v1/epaper/preview-pages/ep1/image/400", stale: true });
    expect([r.pages[0]!.sketch, r.pages[1]!.thumb, r.pages[1]!.sketch?.frames.length]).toEqual([null, null, 2]);
    expect(r.tray).toEqual([{ id: "art_9", headline: "Head art_9", source: "Wire", words: 4 }]);
    expect(r.placed).toBe(2);
  });
  it("an imported edition's tray holds only its own stories", () => {
    expect(flatplan([], articles, new Map(), [], ["art_2"]).tray.map((s) => s.id)).toEqual(["art_2"]);
    expect(wordCount(null)).toBe(0);
  });
});
