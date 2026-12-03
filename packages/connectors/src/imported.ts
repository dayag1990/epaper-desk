import * as cheerio from "cheerio";
import type { Mapping, RawItem } from "@epaper/core";
import type { Adapter, ArticleDraft, IngestContext } from "./types.js";
import { RejectError } from "./types.js";
import { clean } from "./util.js";

// What happens to anything an editor imports (a feed or an uploaded XML file) before it is stored.

/** A story with fewer words than this is a summary, not a story: it is kept, marked, and laid out as a brief. */
export const SUMMARY_WORDS = 90;

const KEEP = new Set(["p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "li", "em", "strong", "b", "i", "a", "img", "div", "span", "article", "section"]);
/** Removed together with everything inside them. */
const DROP = "script,style,iframe,frame,frameset,object,embed,applet,form,input,textarea,select,button,noscript,template,svg,math,link,meta,base,video,audio,source,canvas,title,head";

/** Is this a link we may keep? Only the web, never javascript:, data: or file:. */
export function safeUrl(href: string | undefined | null): string | undefined {
  if (!href) return undefined;
  try {
    const u = new URL(href.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Allow-list HTML: known text tags only, no attributes except web links on <a> and <img>. */
export function sanitizeHtml(html: string): string {
  const $ = cheerio.load(`<div id="__r">${html}</div>`, null, false);
  const root = $("#__r");
  root.find(DROP).remove();
  root.contents().add(root.find("*").contents()).each((_, n: any) => { if (n.type === "comment" || n.type === "directive") $(n).remove(); });
  // deepest first, so unwrapping a parent never loses a child that was still waiting
  for (const el of root.find("*").toArray().reverse() as any[]) {
    const tag = String(el.name).toLowerCase();
    if (!KEEP.has(tag)) { $(el).replaceWith($(el).contents()); continue; }
    const attrs = { ...(el.attribs ?? {}) } as Record<string, string>;
    for (const k of Object.keys(attrs)) $(el).removeAttr(k);
    if (tag === "a" && safeUrl(attrs.href)) $(el).attr("href", safeUrl(attrs.href)!);
    if (tag === "img") {
      if (safeUrl(attrs.src)) $(el).attr("src", safeUrl(attrs.src)!);
      else $(el).remove();
    }
  }
  return root.html() ?? "";
}

// control characters and the invisible direction overrides never belong in a headline or a story
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;
const text = (s: string, max: number) => {
  const c = clean(s.replace(CONTROL, " "));
  return c.length > max ? c.slice(0, max - 1) + "…" : c;
};
const opt = (s: string | null | undefined, max: number) => (s == null ? s : text(s, max) || null);

export const wordCount = (d: Pick<ArticleDraft, "body">) => d.body.reduce((n, b) => n + b.text.split(/\s+/).filter(Boolean).length, 0);

export interface ImportOptions {
  kind: "rss" | "cxml" | "ani";
  /** The credit line the editor typed, for example "Global Voices, CC BY 3.0". Printed with the author. */
  credit?: string | null;
}

/** Clean one imported draft: plain text only, web links only, summaries marked, credit kept. */
export function cleanImported(d: ArticleDraft, o: ImportOptions): ArticleDraft {
  // XML files carry no web link per story: their own made-up address stays
  const url = o.kind === "rss" ? safeUrl(d.url) : d.url;
  // a wire story's deck, dateline, caption and tag list run longer than a feed's: nothing normal in an ANI file is cut
  const max = o.kind === "ani" ? { subhead: 1000, byline: 200, dateline: 120, section: 60, tags: 50, caption: 1000 } : { subhead: 400, byline: 120, dateline: 80, section: 40, tags: 20, caption: 300 };
  if (!url) throw new RejectError("This story has no ordinary web link (http or https), so it was left out.");
  const headline = text(d.headline, 300);
  if (!headline) throw new RejectError("This story has no headline.");
  const body = d.body.map((b) => ({ t: b.t, text: text(b.text, 20_000) })).filter((b) => b.text);
  if (!body.length) throw new RejectError("This story has no text.");
  const credit = opt(o.credit, 120) || null;
  let subhead = opt(d.subhead, max.subhead);
  // a feed's long excerpt only repeats the first paragraph: no standfirst then
  if (o.kind === "rss" && subhead && (subhead.length > 180 || /(\[…\]|\[\.\.\.\]|…|\.\.\.)$/.test(subhead))) subhead = null;
  const author = opt(d.byline, max.byline);
  const out: ArticleDraft = {
    ...d,
    url,
    headline,
    subhead,
    kicker: opt(d.kicker, 80),
    byline: credit ? [author, credit].filter(Boolean).join(" · ") : author,
    dateline: opt(d.dateline, max.dateline),
    section: text(d.section, max.section).toLowerCase() || "news",
    tags: d.tags.map((t) => text(t, 60)).filter(Boolean).slice(0, max.tags),
    body,
    // pictures that are not on the web (the file names inside an XML upload) cannot be fetched, so they are left out
    images: d.images.filter((i) => safeUrl(i.src)).slice(0, 4).map((i) => ({ ...i, src: safeUrl(i.src)!, caption: opt(i.caption, max.caption), credit: opt(i.credit, 200) || credit })),
  };
  const words = wordCount(out);
  if (o.kind === "rss" && words < SUMMARY_WORDS) {
    out.summary_only = true;
    out.priority = Math.min(out.priority, 40); // full stories lead the pages; summaries fill in as briefs
    out.subhead = null;
  }
  if (credit && o.kind === "rss") {
    const host = new URL(url).host.replace(/^www\./, "");
    out.body = [...out.body, { t: "p", text: `${author ? `By ${author.replace(/^by\s+/i, "")}. ` : ""}${credit}. Original story at ${host}.` }];
  }
  return out;
}

const HTML_KEYS = ["content_html", "summary", "subhead"] as const;

/** Wrap a connector so that everything it brings in is cleaned first. */
export function importedAdapter<C>(inner: Adapter<C>, o: ImportOptions): Adapter<C> {
  return {
    ...inner,
    discover: inner.discover.bind(inner),
    fetch: inner.fetch.bind(inner),
    normalize(raw: RawItem, mapping: Mapping | undefined, ctx: IngestContext) {
      if (o.kind === "rss") {
        const item = { ...(raw.data as Record<string, unknown>) };
        for (const k of HTML_KEYS) if (typeof item[k] === "string") item[k] = sanitizeHtml(item[k] as string);
        raw = { ...raw, data: item };
      }
      const d = inner.normalize(raw, mapping, ctx);
      return d ? cleanImported(d, o) : null;
    },
  };
}
