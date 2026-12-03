import { describe, expect, it } from "vitest";
import { PageDocSchema } from "@epaper/core";
import { applyTool, moveTo, resizeItem, syncDocs, type ToolCtx } from "../src/tools";
import { loadTemplate } from "../../../packages/layout/src/templates";
import { packedSpans } from "../src/layout";

const t = loadTemplate(new URL("../../../templates/broadsheet-en/front_a.json", import.meta.url).pathname);
const story = (id: string, over = {}) => ({ id, kind: "story", span: 8, cols: 1, text: { head: id, body: ["x"] }, ...over });
const brief = (id: string, lane: number) => story(id, { span: 8, rank: "brief", group: "g1", lane });
const doc = PageDocSchema.parse({
  page: { no: 1, size: "broadsheet", w_mm: 381, h_mm: 578, template: "front_a", body_pt: 9, layout: "lead-wide" },
  furniture: { masthead: "M", tagline: "", strip: ["", "TODAY", "3 PAGES"] },
  items: [story("it_lead", { rank: "lead" }), brief("it_a", 0), brief("it_b", 1), brief("it_c", 1)], status: "draft", rev: 1,
});
const ctx: ToolCtx = { order: ["pg_1"], templateOf: () => t, hasSrc: () => true };

describe("briefs groups in the editor", () => {
  it("a group is one cell of the grid", () => expect(packedSpans(doc, t)).toEqual([8, 8, 8, 8]));
  it("changing the width of one story changes the group, by button and by edge handle", () => {
    expect(applyTool({ pg_1: doc }, "pg_1", "it_b", "span-", ctx)!.docs.pg_1!.items.map((i) => i.span)).toEqual([8, 7, 7, 7]);
    expect(resizeItem({ pg_1: doc }, "pg_1", "it_c", "e", 4, ctx)!.docs.pg_1!.items.map((i) => i.span)).toEqual([8, 4, 4, 4]);
  });
  it("a story moved inside its group joins the lane it lands in", () => {
    const out = moveTo({ pg_1: doc }, "pg_1", "it_a", 3).pg_1!.items;
    expect(out.map((i) => `${i.id}:${i.lane ?? "-"}`)).toEqual(["it_lead:-", "it_b:1", "it_c:1", "it_a:1"]);
  });
  it("the front page's count follows the pages there are", () => {
    expect(syncDocs({ pg_1: doc }, ["pg_1"]).docs.pg_1!.furniture!.strip[2]).toBe("1 PAGE");
  });
});
