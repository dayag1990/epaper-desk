import JSZip from "jszip";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { LayoutSnapshot } from "@epaper/core";
import { LayoutEngine, planTyped, type PlanResult } from "@epaper/layout";
import { exportIdml, validateIdml } from "../src/index.js";
import { tplSet } from "../../layout/test/helpers.js";
import { typedArticles } from "../../layout/test/typed-fixture.js";

let engine: LayoutEngine, snap: LayoutSnapshot, plan: PlanResult;
beforeAll(async () => {
  engine = await LayoutEngine.launch();
  const arts = typedArticles();
  plan = await planTyped(engine, arts, tplSet("broadsheet-en"), { pages: 4, masthead: "The Test Herald" });
  snap = await engine.snapshot("ed_TYPED1", plan.pages.map((p) => ({ doc: p.doc, template: p.template })), arts);
}, 600000);
afterAll(async () => { await engine.close(); });

describe("IDML of typed newspaper pages", () => {
  it("passes every structural check", async () => {
    const { bytes } = await exportIdml(snap);
    const rep = await validateIdml(bytes, snap);
    expect(rep.problems).toEqual([]);
    expect(rep.maxGeometryDeltaPt).toBeLessThan(0.1);
  });
  it("names a paragraph style for each headline rank, the pull quote, the ears and teasers, and the advertisement's lines", async () => {
    const { styles } = await exportIdml(snap);
    expect(styles).toEqual(expect.arrayContaining(["Story-head-lead", "Story-head-second", "Story-head-brief", "Story-pullquote", "Story-byline", "Story-caption", "Story-kicker", "Page-ear", "Page-teaser", "Ad-head", "Ad-sub", "Ad-body", "Ad-label"]));
  });
  it("keeps every frame's text as text (ears, teasers, advertisement), with a box behind a typeset advertisement", async () => {
    const { bytes } = await exportIdml(snap);
    const zip = await JSZip.loadAsync(bytes);
    const stories = (await Promise.all(Object.keys(zip.files).filter((n) => n.startsWith("Stories/")).map((n) => zip.file(n)!.async("string")))).join("");
    for (const t of plan.pages[0]!.doc.furniture!.teasers!) expect(stories).toContain(t.replace(/&/g, "&amp;").replace(/'/g, "&apos;").split("&apos;")[0]!);
    const ad = plan.pages.flatMap((p) => p.doc.items).find((i) => i.kind === "ad")!;
    expect(stories).toContain(ad.text!.head);
    expect(snap.pages.flatMap((p) => p.frames).some((f) => f.item === ad.id && f.role === "box")).toBe(true);
  });
});
