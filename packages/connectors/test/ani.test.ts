import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ArticleSchema } from "@epaper/core";
import { aniBlocks, aniImageUrl, createAniConnector, detectFormat, feedFormat, importedAdapter, MemoryArticleStore, NO_BASE_NOTE, parseAni, parseImageBase, splitDateline, syncSource, UNKNOWN_FORMAT, uploadFormat, type Fetcher } from "../src/index.js";
import { CTX } from "./helpers.js";

const SAMPLE = readFileSync(fileURLToPath(new URL("../../../fixtures/ani-sample.xml", import.meta.url)), "utf8");
const BASE = "https://pictures.example/ani";
const run = async (cfg: Record<string, unknown>, store = new MemoryArticleStore(), fetcher?: Fetcher) => {
  const rep = await syncSource(importedAdapter(createAniConnector(fetcher), { kind: "ani" }), cfg, undefined, CTX, store);
  return { rep, all: store.all() };
};
const story = (inner: string, id = 'ID="1"') => `<articles><article ${id}><headline>H</headline>${inner}</article></articles>`;
const body = "<content><![CDATA[<p>Some words here.</p>]]></content>";

describe("which format is it (root element only)", () => {
  it.each([
    [SAMPLE, "ani"],
    ['﻿<?xml version="1.0"?>\n<!-- c <rss> -->\n<Articles/>', "ani"],
    ["<ani:articles xmlns:ani=\"u\"></ani:articles>", "ani"],
    ['<?xml version="1.0"?><tps:content xmlns:tps="u"/>', "cxml"],
    ["<content><section/></content>", "cxml"],
    ['<rss version="2.0"/>', "rss"],
    ['<feed xmlns="http://www.w3.org/2005/Atom"></feed>', "rss"],
    ['<rdf:RDF xmlns:rdf="u"></rdf:RDF>', "rss"],
    ["<!doctype html><html></html>", "html"],
    ["<stories><articles/></stories>", null],
    ["<article ID='1'/>", null],
    ['{"articles":[]}', null],
    ["", null],
  ])("%#: %s", (xml, want) => expect(detectFormat(xml)).toBe(want));
  it("says the owner's words when nothing matches, and leaves real feeds and files to their own readers", () => {
    expect(UNKNOWN_FORMAT).toBe("Unknown format. Supported: ContentXML/BlinkCMS, RSS/Atom, ANI XML.");
    for (const x of ["<stories/>", "just words", ""]) {
      expect(() => feedFormat(x)).toThrow(UNKNOWN_FORMAT);
      expect(() => uploadFormat(x)).toThrow(UNKNOWN_FORMAT);
    }
    expect(() => uploadFormat("<!doctype html><html></html>")).toThrow(/DOCTYPE/);
    expect(feedFormat("<!doctype html><html></html>")).toBe("rss"); // the feed reader says "an ordinary web page"
    expect(uploadFormat("<rss/>")).toBe("cxml"); // keeps "Not a ContentXML file"
    expect(feedFormat(SAMPLE)).toBe("ani");
  });
});

describe("the sample story", () => {
  it("maps every field", async () => {
    const { rep, all } = await run({ xml: SAMPLE, image_base: BASE });
    expect(rep.rejected).toEqual([]);
    expect(all).toHaveLength(1);
    const a = all[0]!;
    expect(() => ArticleSchema.parse(a)).not.toThrow();
    expect(a).toMatchObject({
      external_id: "990000101",
      url: "ani://stories/990000101",
      headline: '"Ferries before fanfare": Meera Vantage defends invented Saraya river plan, promises 40 night boats',
      byline: "ANI",
      section: "national",
      tags: ["Politics", "Meera vantage", "Saraya river", "Night ferries", "River transport", "Port kalpana", "Boatmen's union"],
      dateline: "New Delhi [India], December 3 (ANI):",
      lang: "en",
    });
    expect(a.subhead).toBe("Fictional River Transport Minister Meera Vantage said on Thursday that 40 night ferries would serve twelve invented towns before spring. She said fares would stay frozen for a year and that crew rosters would be published before the first boat sails.");
    expect(a.subhead!.length).toBeGreaterThan(180); // a long deck is kept whole
    expect(a.summary_only).toBeUndefined();
    expect(a.photo_note).toBeUndefined();
    expect(a.images).toEqual([expect.objectContaining({ role: "lead", src: "https://pictures.example/ani/ANI-20261203000101.jpg", caption: "Fictional minister Meera Vantage (File Photo/ANI)", credit: "ANI" })]);
    expect(a.body).toHaveLength(10); // one per <br/>, the trailing empty one gone
    expect(a.body[0]!.text).toMatch(/^Fictional River Transport Minister Meera Vantage on Thursday/);
    expect(a.body[0]!.text).toContain('"before the fanfare"');
    expect(a.body[4]!.text).toContain("crews’ rosters");
    expect(a.body[5]!.text).toBe("https://social.example/Meera_Vantage/status/2128000000000000001"); // link gone, its text (a bare address) stays
    expect(a.body[8]!.text).toBe("The invented ministry has set aside money for life jackets and a helpline, and says fares will not change for a year.");
    expect(a.body[9]!.text).toBe("Voting on the fictional River Crossings Bill is expected next week. (ANI)");
    expect(JSON.stringify(a.body)).not.toMatch(/href|<a|noopener/);
  });
  it("without an image base URL comes in without a photo and says so", async () => {
    const { all } = await run({ xml: SAMPLE });
    expect(all[0]!.images).toEqual([]);
    expect(all[0]!.photo_note).toBe(NO_BASE_NOTE);
  });
  it("is never marked as a summary, however short", async () => {
    const { all } = await run({ xml: story(body) });
    expect(all[0]!.summary_only).toBeUndefined();
    expect(all[0]!.photo_note).toBeUndefined(); // no picture named: nothing to say
  });
  it("a long story is not cut", async () => {
    const paras = Array.from({ length: 60 }, (_, i) => `Paragraph ${i} ${"word ".repeat(60)}end${i}.`);
    const { all } = await run({ xml: story(`<summary>${"deck ".repeat(150)}</summary><content><p>${paras.join("<br/>\n")}</p></content>`) });
    expect(all[0]!.body).toHaveLength(60);
    expect(all[0]!.body[59]!.text.endsWith("end59.")).toBe(true);
    expect(all[0]!.subhead!.endsWith("deck")).toBe(true);
  });
});

describe("tolerant where the description is silent", () => {
  const html = '<p>New Delhi [India], December 3 (ANI): One <a href="https://x.example/">linked</a> word.<br/>Two.</p><p>Three.</p>';
  it.each([
    ["CDATA", `<![CDATA[${html}]]>`],
    ["escaped HTML", html.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")],
    ["child elements", html],
  ])("content as %s", async (_n, c) => {
    const { all } = await run({ xml: story(`<content>${c}</content>`) });
    expect(all[0]!.body.map((b) => b.text)).toEqual(["One linked word.", "Two.", "Three."]);
    expect(all[0]!.dateline).toBe("New Delhi [India], December 3 (ANI):");
  });
  it.each([
    ["National, World", "Politics|Courts", "a; b"],
    ["<cat>National</cat><cat>World</cat>", "<subcat>Politics</subcat> <subcat>Courts</subcat>", "<keyword>a</keyword><keyword>b</keyword>"],
    ["National|World", "Politics,Courts", "a,b"],
  ])("categories as %s", async (c, s, k) => {
    const { all } = await run({ xml: story(`<cats>${c}</cats><subcats>${s}</subcats><keywords>${k}</keywords>${body}`) });
    expect(all[0]).toMatchObject({ section: "national", tags: ["World", "Politics", "Courts", "a", "b"] });
  });
  it("no cats: the first subcat is the section; neither: news", async () => {
    expect((await run({ xml: story(`<subcats>Sports, Cricket</subcats>${body}`) })).all[0]).toMatchObject({ section: "sports", tags: ["Cricket"] });
    expect((await run({ xml: story(body) })).all[0]).toMatchObject({ section: "news", tags: [] });
  });
  it.each(['ID="7"', 'id="7"', 'Id=" 7 "'])("%s, a BOM and blank lines first", async (id) => {
    const { all } = await run({ xml: "﻿\n\n" + story(body, id) });
    expect(all[0]!.external_id).toBe("7");
  });
  it("a story without an ID or text is left out with the reason; the others arrive", async () => {
    const xml = `<articles><article><headline>A</headline>${body}</article><article ID="2"><headline>B</headline><content/></article><article ID="3"><headline>C</headline>${body}</article></articles>`;
    const { rep, all } = await run({ xml });
    expect(all.map((a) => a.external_id)).toEqual(["3"]);
    expect(rep.rejected.map((r) => r.reasons[0])).toEqual([expect.stringMatching(/no article ID/), expect.stringMatching(/2 has no text/)]);
  });
  it("scripts, handlers and pictures inside the text never come through", () => {
    expect(aniBlocks('<p onclick="x()">Safe<script>alert(1)</script> text<img src=x onerror=y><figure><figcaption>no</figcaption></figure></p><iframe>no</iframe>')).toEqual([{ t: "p", text: "Safe text" }]);
    expect(aniBlocks("Line one &amp; more\nLine two")).toEqual([{ t: "p", text: "Line one & more" }, { t: "p", text: "Line two" }]);
  });
  it("DTDs and broken XML are refused in plain words", () => {
    expect(() => parseAni('<!DOCTYPE articles [<!ENTITY x SYSTEM "file:///etc/passwd">]><articles/>')).toThrow(/DOCTYPE or ENTITY/);
    expect(() => parseAni("<articles><article>")).toThrow(/not well-formed/);
    expect(() => parseAni("<other/>")).toThrow(UNKNOWN_FORMAT);
  });
});

describe("datelines", () => {
  it.each([
    "New Delhi [India], December 3 (ANI):",
    "Washington, DC [US], December 3 (ANI):",
    "New Delhi, [India] December 3 (ANI):",
    "New Delhi [India] December 3 (ANI):",
    "Mumbai (Maharashtra) [India], December 3 (ANI):",
    "Washington, D.C. [US], Dec. 3 (ANI):",
    "Tel Aviv [Israel], December 3, 2026 (ANI/TPS):",
    "New Delhi [India], December 3 (ANI) :",
  ])("%s", (d) => {
    expect(splitDateline([{ t: "p", text: `${d} The story.` }])).toEqual({ dateline: d, body: [{ t: "p", text: "The story." }] });
    expect(splitDateline([{ t: "p", text: d }, { t: "p", text: "Next." }])).toEqual({ dateline: d, body: [{ t: "p", text: "Next." }] });
  });
  it.each([
    "The minister spoke on December 3 about ANI.",
    "Voting is scheduled for today. (ANI)",
    "He told reporters: \"On May 3 (ANI): nothing\".",
    "new delhi, December 3 (ANI): lower case is not a place",
  ])("leaves %s alone", (t) => expect(splitDateline([{ t: "p", text: t }])).toEqual({ dateline: null, body: [{ t: "p", text: t }] }));
});

describe("image base URL + imagename", () => {
  it("joins under the base only", () => {
    expect(aniImageUrl("https://p.example/a", "x.jpg")).toBe("https://p.example/a/x.jpg");
    expect(aniImageUrl("https://p.example/a/", "2026/12/my pic.jpg")).toBe("https://p.example/a/2026/12/my%20pic.jpg");
    expect(aniImageUrl("http://p.example", "x%20y.jpg")).toBe("http://p.example/x%20y.jpg");
  });
  it.each(["../x.jpg", "a/../../x.jpg", "..%2Fx.jpg", "%2e%2e/x.jpg", "%252e%252e/x.jpg", "..\\x.jpg", "/etc/passwd", "//evil.example/x.jpg", "https://evil.example/x.jpg", "http:x.jpg", "javascript:alert(1)", "data:image/png;base64,AA", "x.jpg?to=1", "x.jpg#f", "a//b.jpg", ".", "", "a\u0000.jpg"])("never %j", (n) => expect(aniImageUrl("https://p.example/a/", n)).toBeNull());
  it.each(["ftp://p.example/", "file:///etc/", "javascript:alert(1)", "pictures", "https://u:p@p.example/", "https://p.example/?q=", "https://p.example/#x"])("base %s is refused", (b) => expect(() => parseImageBase(b)).toThrow(/image base URL/));
  it("a bad picture name means no photo, with the reason", async () => {
    const { all } = await run({ xml: story(`<imagename>../../secret.jpg</imagename>${body}`), image_base: BASE });
    expect(all[0]!.images).toEqual([]);
    expect(all[0]!.photo_note).toMatch(/not a plain file name/);
  });
});

describe("re-reading", () => {
  it("the same file twice is unchanged, a corrected one updates, adding the base adds the photo", async () => {
    const store = new MemoryArticleStore();
    await run({ xml: SAMPLE }, store);
    expect((await run({ xml: SAMPLE }, store)).rep).toMatchObject({ created: 0, unchanged: 1 });
    expect((await run({ xml: SAMPLE.replace("40 night boats", "42 night boats") }, store)).rep).toMatchObject({ created: 0, updated: 1 });
    const r = await run({ xml: SAMPLE, image_base: BASE }, store);
    expect(r.rep).toMatchObject({ created: 0, updated: 1 });
    expect(r.all).toHaveLength(1);
    expect(r.all[0]!.images).toHaveLength(1);
    expect(r.all[0]!.photo_note).toBeUndefined();
  });
  it("a source without a base keeps a photo already held for the same picture name, and only then", async () => {
    const held = { "990000101": "https://other.example/pics/ANI-20261203000101.jpg" };
    expect((await run({ xml: SAMPLE, known: held })).all[0]!.images[0]!.src).toBe(held["990000101"]);
    expect((await run({ xml: SAMPLE.replace("ANI-20261203000101", "ANI-new"), known: held })).all[0]!.images).toEqual([]);
  });
  it("reads a web address through the fetcher it is given", async () => {
    const seen: string[] = [];
    const f: Fetcher = { get: async (url) => (seen.push(url), { url, status: 200, contentType: "text/xml", text: SAMPLE }) };
    expect((await run({ url: "https://wire.example/ani.xml" }, undefined, f)).all).toHaveLength(1);
    expect(seen).toEqual(["https://wire.example/ani.xml"]);
  });
});
