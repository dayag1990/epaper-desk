import * as cheerio from "cheerio";
import { DOMParser, XMLSerializer } from "@xmldom/xmldom";
import { z } from "zod";
import type { BodyBlock, Connector, Mapping, RawItem } from "@epaper/core";
import type { Adapter, ArticleDraft, IngestContext } from "./types.js";
import { RejectError } from "./types.js";
import { PoliteFetcher, type Fetcher } from "./fetcher.js";
import { sanitizeHtml } from "./imported.js";
import { UNKNOWN_FORMAT } from "./detect.js";
import { refuseDtd } from "./xmlguard.js";
import { clean, decodeEntities, detectScript, stableAssetId, stripHtml } from "./util.js";

// ANI XML: <articles><article ID="..."> author, headline, cats, subcats, keywords, imagename, caption, summary, content </article></articles>.
// content is HTML with <p> and <br/>. There is no date and no link per story; the dateline sits at the start of the text.

export const ANI_PHOTO_CREDIT = "ANI";

// ---- the image base URL -------------------------------------------------------------

const BAD_BASE = "The image base URL must be an ordinary web address that starts with http:// or https://, for example https://pictures.example/ani/.";

/** The per-source "image base URL", checked and ending in "/". Throws in plain words. */
export function parseImageBase(raw: string): string {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new RejectError(BAD_BASE); }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || u.search || u.hash || /[?#]/.test(raw)) throw new RejectError(BAD_BASE);
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  return u.href;
}

/**
 * base + imagename. The name may only ever be a file (or folder/file) UNDER the base: no other address, no leading slash,
 * no "..", no backslash, no query. Null when it is anything else.
 */
export function aniImageUrl(base: string, imagename: string): string | null {
  let name = imagename.trim();
  try { name = decodeURIComponent(name); } catch { /* a lone % is just a character */ }
  if (!name || name.length > 300 || /[\u0000-\u001F\u007F\\?#]/.test(name) || /^[a-z][a-z0-9+.-]*:/i.test(name) || name.startsWith("/")) return null;
  const parts = name.split("/");
  if (parts.some((p) => !p.trim() || p === "." || p === ".." || /%(2e|2f|5c)/i.test(p))) return null;
  const root = new URL(parseImageBase(base));
  const out = new URL(root.href + parts.map(encodeURIComponent).join("/"));
  return out.origin === root.origin && out.pathname.startsWith(root.pathname) ? out.href : null;
}

export const NO_BASE_NOTE = "No photo: no image base URL is set for this source. Set it on the Sources screen, then press \"Sync now\" (or upload the file again).";
const badNameNote = (n: string) => `No photo: the picture name in the file ("${n.slice(0, 80)}") is not a plain file name under the image base URL.`;

// ---- reading the XML ----------------------------------------------------------------

export interface AniRaw {
  id: string; author: string; headline: string; cats: string[]; subcats: string[]; keywords: string[];
  imagename: string; caption: string; summary: string; content: string;
}

const elements = (el: any): any[] => {
  const out: any[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n);
  return out;
};
const child = (el: any, name: string): any => elements(el).find((n) => String(n.localName).toLowerCase() === name);
/** A short field as plain text, whether it came as text, CDATA, escaped HTML or child elements. */
const field = (el: any): string => {
  if (!el) return "";
  const t = String(el.textContent ?? "");
  return /<\/?[a-z][^>]*>|&#?\w+;/i.test(t) ? stripHtml(t.replace(/<br\s*\/?>/gi, " ")) : clean(t);
};
/** cats / subcats / keywords: "a, b", "a|b", "a; b", or one child element each. */
function list(el: any): string[] {
  if (!el) return [];
  const kids = elements(el);
  if (kids.length) return kids.flatMap(list);
  return field(el).split(/[,|;]/).map((s) => s.trim()).filter(Boolean);
}
/** <content> as an HTML string: CDATA or escaped HTML is its text; real child elements are written back out as markup. */
function markup(el: any): string {
  if (!el) return "";
  if (!elements(el).length) return String(el.textContent ?? "");
  const s = new XMLSerializer();
  let out = "";
  for (let n = el.firstChild; n; n = n.nextSibling) out += n.nodeType === 4 ? n.nodeValue : s.serializeToString(n);
  return out.replace(/<(\/?)[A-Za-z][\w.-]*:/g, "<$1");
}

export function parseAni(input: string): AniRaw[] {
  const xml = input.replace(/^[﻿\s]+/, "");
  refuseDtd(xml);
  const problems: string[] = [];
  let doc: any;
  try {
    doc = new DOMParser({ onError: (level: string, msg: string) => { if (level !== "warning") problems.push(msg); } }).parseFromString(xml, "application/xml");
  } catch (e) {
    problems.push((e as Error).message);
  }
  if (problems.length || !doc?.documentElement) throw new RejectError("XML is not well-formed" + (problems[0] ? " (" + problems[0].split("\n")[0] + ")" : ""));
  const root: any = doc.documentElement;
  if (String(root.localName).toLowerCase() !== "articles") throw new RejectError(UNKNOWN_FORMAT);
  return elements(root).filter((n) => String(n.localName).toLowerCase() === "article").map((a): AniRaw => {
    const id = Array.from(a.attributes as ArrayLike<any>).find((x: any) => String(x.localName ?? x.name).toLowerCase() === "id") as any;
    return {
      id: clean(String(id?.value ?? "")),
      author: field(child(a, "author")),
      headline: field(child(a, "headline")),
      cats: list(child(a, "cats")),
      subcats: list(child(a, "subcats")),
      keywords: list(child(a, "keywords")),
      imagename: clean(String(child(a, "imagename")?.textContent ?? "")),
      caption: field(child(a, "caption")),
      summary: field(child(a, "summary")),
      content: markup(child(a, "content")),
    };
  });
}

// ---- the story text -----------------------------------------------------------------

const BLOCK = new Set(["p", "div", "section", "article", "ul", "ol", "li", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6", "table", "tr"]);

/** HTML to paragraphs: every <p> and every <br/> starts a new one; links and other inline tags keep only their text. */
export function aniBlocks(html: string): BodyBlock[] {
  const marked = /<[a-z!/]/i.test(html);
  const safe = marked ? sanitizeHtml(html.replace(/<figure[\s\S]*?<\/figure>/gi, " ")) : "";
  const out: BodyBlock[] = [];
  let buf = "";
  const flush = (t: BodyBlock["t"]) => { const c = clean(buf); if (c) out.push({ t, text: c }); buf = ""; };
  if (!marked) {
    // no markup at all: every line is a paragraph
    for (const line of decodeEntities(html.replace(/</g, "&lt;")).split(/\r?\n/)) { buf = line; flush("p"); }
    return out;
  }
  const $ = cheerio.load(`<div id="__r">${safe}</div>`, null, false);
  const walk = (n: any, t: BodyBlock["t"]) => {
    for (const c of n.children ?? []) {
      if (c.type === "text") { buf += c.data; continue; }
      if (c.type !== "tag") continue;
      const tag = String(c.name).toLowerCase();
      if (tag === "br") flush(t);
      else if (BLOCK.has(tag)) {
        const inner: BodyBlock["t"] = /^h\d$/.test(tag) ? "h" : tag === "blockquote" || t === "quote" ? "quote" : "p";
        flush(t); walk(c, inner); flush(inner);
      } else walk(c, t);
    }
  };
  walk($("#__r")[0], "p");
  flush("p");
  return out;
}

const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\\.?|Feb\\.?|Mar\\.?|Apr\\.?|Jun\\.?|Jul\\.?|Aug\\.?|Sept?\\.?|Oct\\.?|Nov\\.?|Dec\\.?)";
// "New Delhi [India], December 3 (ANI):" and its usual variations: a place that ends in "]" or ",", a month and day, "(ANI)"
const DATELINE = new RegExp(`^\\s*([\\p{Lu}\\[][^:!?"\\u201C\\u201D]{1,90}?[\\],]\\s*${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,\\s*\\d{4})?\\s*,?\\s*\\(\\s*ANI[^()]{0,30}\\)(?:\\s*[:\\u2013\\u2014]|\\s+-)?)\\s*`, "u");

/** Take the dateline off the start of the story. A first paragraph that is only the dateline disappears. */
export function splitDateline(body: BodyBlock[]): { dateline: string | null; body: BodyBlock[] } {
  const first = body[0];
  const m = first ? DATELINE.exec(first.text) : null;
  if (!first || !m) return { dateline: null, body };
  const rest = first.text.slice(m[0].length).trim();
  return { dateline: m[1]!.trim(), body: rest ? [{ ...first, text: rest }, ...body.slice(1)] : body.slice(1) };
}

const unique = (xs: string[]) => { const seen = new Set<string>(); return xs.filter((x) => x && !seen.has(x.toLowerCase()) && !!seen.add(x.toLowerCase())); };

export interface AniDraftOptions {
  image_base?: string | null;
  /** photos already held for stories of this paper (article ID -> picture address), so an import without a base never strips one */
  known?: Record<string, string>;
}

export function aniToDraft(a: AniRaw, o: AniDraftOptions, fetchedAt: string): ArticleDraft {
  if (!a.id) throw new RejectError(`This story has no article ID${a.headline ? ` ("${a.headline.slice(0, 60)}")` : ""}, so it was left out.`);
  if (a.id.length > 200) throw new RejectError("This story's article ID is too long.");
  if (!a.headline) throw new RejectError(`Story ${a.id} has no headline.`);
  const { dateline, body } = splitDateline(aniBlocks(a.content));
  if (!body.length) throw new RejectError(`Story ${a.id} has no text.`);
  const section = a.cats[0] ?? a.subcats[0] ?? "news";
  const otherCats = [...a.cats.slice(1), ...(a.cats.length ? a.subcats : a.subcats.slice(1))];
  let src: string | null = null;
  let note: string | undefined;
  if (a.imagename) {
    if (o.image_base) {
      src = aniImageUrl(o.image_base, a.imagename);
      if (!src) note = badNameNote(a.imagename);
    } else {
      const held = o.known?.[a.id];
      if (held && sameName(held, a.imagename)) src = held;
      else note = NO_BASE_NOTE;
    }
  }
  const sample = a.headline + " " + body.map((b) => b.text).join(" ");
  const { lang, script } = detectScript(sample);
  return {
    external_id: a.id,
    url: "ani://stories/" + encodeURIComponent(a.id),
    lang,
    script,
    section,
    tags: unique([...otherCats, ...a.keywords]),
    priority: 50,
    kicker: null,
    headline: a.headline,
    subhead: a.summary || null,
    byline: a.author || null,
    dateline,
    body,
    images: src ? [{ asset_id: stableAssetId(src), role: "lead", src, caption: a.caption || null, credit: ANI_PHOTO_CREDIT }] : [],
    ...(note ? { photo_note: note } : {}),
    published_at: fetchedAt,
    updated_at: fetchedAt,
  };
}

/** Does this picture address end in this picture name? */
function sameName(src: string, imagename: string): boolean {
  const probe = aniImageUrl("https://x.invalid/", imagename);
  return !!probe && new URL(src).pathname.endsWith(new URL(probe).pathname);
}

/** The photos already held for ANI stories (article ID -> picture address). */
export function knownPhotos(stories: readonly { external_id: string; images?: { src: string }[] }[]): Record<string, string> {
  return Object.fromEntries(stories.filter((a) => a.images?.[0]?.src).map((a) => [a.external_id, a.images![0]!.src]));
}

// ---- the connector ------------------------------------------------------------------

export const AniConfigSchema = z
  .object({
    url: z.string().url().optional(),
    xml: z.string().optional(),
    limit: z.number().int().positive().max(200).default(50),
    image_base: z.string().nullish(),
    known: z.record(z.string()).optional(),
  })
  .refine((c) => !!c.url || !!c.xml, { message: "give either a web address or the XML text" });
export type AniConfig = z.infer<typeof AniConfigSchema>;

export function createAniConnector(fetcher: Fetcher = new PoliteFetcher()): Adapter<AniConfig> & Connector<AniConfig> {
  return {
    kind: "ani",
    configSchema: AniConfigSchema as unknown as z.ZodType<AniConfig>,
    async *discover(cfg) {
      const text = cfg.xml ?? (await fetcher.get(cfg.url!, { accept: "application/xml, text/xml" })).text;
      for (const [index, item] of parseAni(text).entries()) yield { id: item.id || `story ${index + 1} in the file`, item, image_base: cfg.image_base, known: cfg.known };
    },
    async fetch(_cfg, ref): Promise<RawItem> {
      const r = ref as { id: string; item: AniRaw; image_base?: string | null; known?: Record<string, string> };
      return { ref: { id: r.id }, format: "xml", data: { item: r.item, image_base: r.image_base, known: r.known }, fetchedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") };
    },
    normalize(raw: RawItem, _mapping: Mapping | undefined, _ctx: IngestContext): ArticleDraft {
      const d = raw.data as { item: AniRaw } & AniDraftOptions;
      return aniToDraft(d.item, d, raw.fetchedAt);
    },
  };
}
