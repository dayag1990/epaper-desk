import { RejectError } from "./types.js";
import { refuseDtd } from "./xmlguard.js";

// Which kind of document is this? Decided by the root element alone, in this one place, for uploads and feed addresses alike.

export const UNKNOWN_FORMAT = "Unknown format. Supported: ContentXML/BlinkCMS, RSS/Atom, ANI XML.";
export type DocFormat = "cxml" | "rss" | "ani" | "html";

/** The name of the root element (as written, prefix included), without parsing the document. Null when there is none. */
export function rootName(xml: string): string | null {
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (i < xml.length && /\s/.test(xml[i]!)) i++;
    if (xml[i] !== "<") return null;
    const close = xml.startsWith("<!--", i) ? "-->" : xml.startsWith("<?", i) ? "?>" : xml.startsWith("<!", i) ? ">" : null;
    if (!close) return /^<([^\s/<>!?"'=][^\s/<>"'=]{0,100})(?=[\s/>])/.exec(xml.slice(i, i + 120))?.[1] ?? null;
    const end = xml.indexOf(close, i + 2);
    if (end < 0) return null;
    i = end + close.length;
  }
}

export function detectFormat(xml: string): DocFormat | null {
  const name = rootName(xml);
  if (/^\s*(<!--[\s\S]*?-->\s*)*<(!doctype\s+html|html[\s>])/i.test(xml.slice(0, 4000).replace(/^﻿/, ""))) return "html";
  if (!name) return null;
  const local = name.slice(name.indexOf(":") + 1);
  if (name === "rss" || name === "feed" || name === "rdf:RDF" || /:(rss|feed)$/.test(name)) return "rss";
  if (local === "content") return "cxml";
  if (local.toLowerCase() === "articles") return "ani";
  return null;
}

/**
 * What a web address gave us: "ani", or "rss" for everything the feed reader should judge itself (a real feed, or an ordinary
 * web page or a ContentXML file, for which it has its own words). Anything else is an unknown format.
 */
export function feedFormat(text: string): "ani" | "rss" {
  const f = detectFormat(text);
  if (f === "html") return "rss";
  refuseDtd(text);
  if (!f) throw new RejectError(UNKNOWN_FORMAT);
  return f === "ani" ? "ani" : "rss";
}

/** What an uploaded file is: "ani", or "cxml" for everything the ContentXML reader should judge itself. */
export function uploadFormat(text: string): "ani" | "cxml" {
  refuseDtd(text);
  const f = detectFormat(text);
  if (!f || f === "html") throw new RejectError(UNKNOWN_FORMAT);
  return f === "ani" ? "ani" : "cxml";
}
