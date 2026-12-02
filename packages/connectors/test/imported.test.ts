import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ArticleSchema } from "@epaper/core";
import { cleanImported, createRssConnector, cxmlConnector, importedAdapter, LIMITS, MemoryArticleStore, parseCXML, parseFeed, sanitizeHtml, syncSource, type Fetcher } from "../src/index.js";
import { CTX } from "./helpers.js";

const feed = (items: string) => `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>t</title>${items}</channel></rss>`;
const item = (n: number, body: string, extra = "") => `<item><guid>g${n}</guid><link>https://news.example/a/${n}</link><title>Story ${n}</title><dc:creator>Asha Rao</dc:creator><description>Short ${n}.</description>${body ? `<content:encoded><![CDATA[${body}]]></content:encoded>` : ""}${extra}</item>`;
const long = `<p>${"word ".repeat(200)}</p>`;
const fetcher = (text: string): Fetcher => ({ get: async (url) => ({ url, status: 200, contentType: "application/xml", text }) });
const run = async (xml: string, credit?: string, limit?: number) => {
  const store = new MemoryArticleStore();
  const rep = await syncSource(importedAdapter(createRssConnector(fetcher(xml)), { kind: "rss", credit }), { url: "https://news.example/feed" }, undefined, CTX, store, { limit });
  return { rep, all: store.all() };
};

describe("no document type definitions", () => {
  const evil = (decl: string) => `<?xml version="1.0"?>${decl}<rss version="2.0"><channel><item><title>&x;</title></item></channel></rss>`;
  it.each([
    '<!DOCTYPE rss [<!ENTITY x SYSTEM "file:///etc/passwd">]>',
    '<!DOCTYPE rss [<!ENTITY x "aaaa"><!ENTITY y "&x;&x;&x;">]>',
    '<!DOCTYPE rss SYSTEM "http://169.254.169.254/x.dtd">',
    '<!-- <![CDATA[ --> <!DOCTYPE rss> <!-- ]]> -->',
    '<!doctype rss>',
  ])("a feed with %s is refused", (d) => expect(() => parseFeed(evil(d), "https://a.example/")).toThrow(/DOCTYPE or ENTITY/));
  it("so is ContentXML", () => {
    const xml = '<?xml version="1.0"?><!DOCTYPE content [<!ENTITY x SYSTEM "file:///etc/hostname">]><content><section><context type="story"><p type="Story-head">&x;</p></context></section></content>';
    expect(() => parseCXML(xml)).toThrow(/DOCTYPE or ENTITY/);
  });
  it("a DOCTYPE quoted inside a story's CDATA is only text", () => {
    expect(parseFeed(feed(item(1, "<!DOCTYPE html><p>hi</p>")), "https://a.example/")).toHaveLength(1);
  });
  it("a web page and a non-feed get plain words", () => {
    expect(() => parseFeed("<!DOCTYPE html><html><body>x</body></html>", "https://a.example/")).toThrow(/not an RSS or Atom feed/);
    expect(() => parseFeed('{"json":true}', "https://a.example/")).toThrow(/not an RSS or Atom feed/);
  });
});

describe("cleaning imported HTML", () => {
  it("keeps text tags and web links, drops scripts, frames, styles, handlers and javascript:", () => {
    const out = sanitizeHtml(`<p onclick="x()" style="a" class="b">Hi <a href="javascript:alert(1)">bad</a> <a href=" JaVaScRiPt:alert(1)">bad2</a> <a href="https://ok.example/">ok</a></p>
      <script>alert(1)</script><style>p{}</style><iframe src="https://x.example"></iframe><img src="x" onerror="alert(1)"><img src="data:image/png;base64,AA"><img src="https://img.example/a.jpg" onload=x>
      <svg onload=alert(1)><script>1</script></svg><object data="x"></object><form><input></form><custom onmouseover=x>kept words</custom><!-- secret -->`);
    expect(out).not.toMatch(/script|iframe|style|onclick|onerror|onload|onmouseover|javascript|data:|<svg|<object|<form|<input|<custom|secret/i);
    expect(out).toContain('<a href="https://ok.example/">ok</a>');
    expect(out).toContain('<img src="https://img.example/a.jpg">');
    expect(out).toContain("kept words");
  });
  it("a story arrives as plain text blocks with web links only", async () => {
    const { all, rep } = await run(feed(item(1, `${long}<p>safe<script>steal()</script><iframe src=x></iframe></p>`) + `<item><guid>j</guid><link>javascript:alert(1)</link><title>J</title><description>x</description></item>`));
    expect(all).toHaveLength(1);
    expect(rep.rejected).toHaveLength(1);
    expect(JSON.stringify(all[0])).not.toMatch(/steal|iframe|javascript/);
    expect(ArticleSchema.safeParse(all[0]).success).toBe(true);
  });
});

describe("summaries, credit and the story limit", () => {
  it("marks short feed items as summaries, keeps them, and ranks them below full stories", async () => {
    const { all } = await run(feed(item(1, long) + item(2, "")));
    const full = all.find((a) => a.headline === "Story 1")!, brief = all.find((a) => a.headline === "Story 2")!;
    expect(full.summary_only).toBeUndefined();
    expect(brief.summary_only).toBe(true);
    expect(brief.priority).toBeLessThan(full.priority);
    expect(brief.body).toEqual([{ t: "p", text: "Short 2." }]);
  });
  it("keeps the author and prints the credit with the link's site", async () => {
    const { all } = await run(feed(item(1, long)), "Global Voices, CC BY 3.0");
    expect(all[0]!.byline).toBe("Asha Rao · Global Voices, CC BY 3.0");
    expect(all[0]!.body.at(-1)!.text).toBe("By Asha Rao. Global Voices, CC BY 3.0. Original story at news.example.");
    expect(all[0]!.url).toBe("https://news.example/a/1");
  });
  it("takes at most 50 stories in one fetch", async () => {
    const { rep } = await run(feed(Array.from({ length: 80 }, (_, i) => item(i, "")).join("")), undefined, LIMITS.storiesPerSync);
    expect(rep.created).toBe(50);
    expect([LIMITS.sourcesPerPaper, LIMITS.syncsPerHour]).toEqual([10, 6]);
  });
  it("takes the BlinkCMS sample, without the pictures the file only names", async () => {
    const xml = readFileSync(fileURLToPath(new URL("../../../fixtures/blinkcms-poc.cxml", import.meta.url)), "utf8");
    const store = new MemoryArticleStore();
    const rep = await syncSource(importedAdapter(cxmlConnector, { kind: "cxml" }), { xml }, undefined, CTX, store);
    expect(rep.rejected).toEqual([]);
    expect(rep.created).toBe(9);
    expect(store.all().every((a) => a.images.length === 0 && !a.summary_only)).toBe(true);
  });
  it("refuses a story with no words", () => {
    expect(() => cleanImported({ headline: "x", url: "https://a.example/", body: [{ t: "p", text: " " }], images: [], tags: [], section: "n", priority: 50 } as never, { kind: "rss" })).toThrow(/no text/);
  });
});
