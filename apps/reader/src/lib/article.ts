/* A story's words and pictures, read out of the page PDF: what is printed is what is shown. No DOM.
 * The type sizes tell headline, standfirst, byline, body, caption and credit apart; the PDF keeps reading order. */
import type { Rect } from "./zones";

/** One run of text. x, y: left end of its baseline, page units from the top left. */
export interface Run { x: number; y: number; w: number; size: number; text: string }
export interface PageContent { w: number; h: number; runs: Run[]; pictures: Rect[] /* 0-1 fractions */ }
export interface Line { x: number; y: number; end: number; size: number; text: string }
export interface Picture { page: number; rect: Rect; caption: string; credit: string }
export interface Article { deck: string; byline: string; paragraphs: string[]; pictures: Picture[] }

/** Runs, in the order the page draws them, joined into printed lines. */
export function linesOf(runs: readonly Run[]): Line[] {
  const out: Line[] = [];
  let cur: Line | null = null;
  for (const r of runs) {
    if (!r.text) continue;
    // a run of spaces: justified type reports a width that need not match the gap, so it never moves the end of the line
    if (!r.text.trim()) { if (cur && Math.abs(r.y - cur.y) < cur.size * 0.4 && !/\s$/.test(cur.text)) cur.text += " "; continue; }
    const same: boolean = !!cur && Math.abs(r.y - cur.y) < cur.size * 0.4 && Math.abs(r.size - cur.size) < cur.size * 0.08
      && r.x >= cur.end - cur.size * 0.5 && r.x - cur.end < cur.size * 6;
    if (!same || !cur) {
      cur = { x: r.x, y: r.y, end: r.x + r.w, size: r.size, text: r.text };
      out.push(cur);
      continue;
    }
    const space = r.x - cur.end > r.size * 0.12 && !/\s$/.test(cur.text) && !/^\s/.test(r.text);
    cur.text += (space ? " " : "") + r.text; // (a space already there is kept as it is)
    cur.end = r.x + r.w;
  }
  for (const l of out) l.text = l.text.replace(/\s+/g, " ").trim();
  return out.filter((l) => l.text);
}

/** The body size: the size most of the characters on the page are set in. */
export function bodySize(lines: readonly Line[]): number {
  const n = new Map<number, number>();
  for (const l of lines) { const k = Math.round(l.size * 10) / 10; n.set(k, (n.get(k) ?? 0) + l.text.length); }
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

const inRects = (rects: readonly (readonly number[])[], x: number, y: number) => rects.some((r) => x >= r[0]! && x <= r[0]! + r[2]! && y >= r[1]! && y <= r[1]! + r[3]!);
const isCaps = (s: string) => /\p{Lu}/u.test(s) && s === s.toUpperCase();
const nameCase = (s: string) => s.toLowerCase().replace(/(^|[\s\-'’.])(\p{Ll})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\bBy\b/g, "by").replace(/\bAnd\b/g, "and");
const CONTINUED = /^(continued (on|from) (page )?\d+|(see|from|turn to) page \d+)\b.{0,12}$/i;
/** Join two pieces of running text: a line that ends in a hyphen keeps it and takes no space. */
export const glue = (a: string, b: string) => (!a ? b : /­$/.test(a) ? a.slice(0, -1) + b : /\p{L}[-‐]$/u.test(a) ? a + b : `${a} ${b}`);

/** The part of a story that is inside `rects` (0-1) of one page. */
export function articleFrom(page: PageContent, pageNo: number, rects: readonly (readonly number[])[], title: string): Article {
  const lines = linesOf(page.runs.filter((r) => inRects(rects, (r.x + r.w / 2) / page.w, (r.y - r.size * 0.3) / page.h)));
  // the story's own body size (stories on one page may differ a little)
  const B = bodySize(lines) || bodySize(linesOf(page.runs));
  const pics = pictures(page, pageNo, rects, lines, B);
  const body: Line[] = [], deck: string[] = [];
  let byline = "", cap = "";
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const t = norm(title);
  for (const l of lines) {
    if (pics.captions.has(l)) continue;
    const k = l.size / B;
    if (CONTINUED.test(l.text)) continue;
    if (k >= 2.5 && l.text.length <= 2) { cap = l.text; continue; } // drop cap
    if (!body.length && !byline && k < 1.25 && isCaps(l.text) && l.text.length <= 50 && !/[.!?]$/.test(l.text)) { byline = nameCase(l.text); continue; }
    if (!body.length && !byline && /^by \p{Lu}/iu.test(l.text) && l.text.length <= 50) { byline = l.text; continue; }
    if (k >= 1.7 || (k > 1.07 && norm(l.text).length > 3 && t.includes(norm(l.text)))) continue; // the headline: the panel shows it already
    if (k > 1.07) { if (!body.length) deck.push(l.text); continue; } // standfirst; later on it is a pull quote, which repeats the body
    if (k < 0.93) continue; // small print that belongs to no picture
    body.push(l);
  }
  const paragraphs: string[] = [];
  let beside = !!cap; // still on the lines that stand beside the drop cap
  body.forEach((l, i) => {
    let colX = l.x;
    for (const o of body) if (o.x < colX && l.x - o.x <= B * 3) colX = o.x;
    beside &&= Math.abs(l.x - body[0]!.x) < 1;
    const indented = !beside && l.x - colX > B * 0.5;
    if (i === 0 || indented) paragraphs.push(l.text);
    else paragraphs[paragraphs.length - 1] = glue(paragraphs[paragraphs.length - 1]!, l.text);
  });
  const standfirst = deck.reduce(glue, "");
  if (cap && paragraphs.length) paragraphs[0] = withCap(cap, paragraphs[0]!, [title, standfirst, ...paragraphs]);
  return { deck: standfirst, byline, paragraphs, pictures: pics.list };
}

/** Put a drop cap back in front of its paragraph. "A" and "I" may be words of their own, and the page does not say:
 *  they are, when the rest of the first word is a word the story uses elsewhere ("A" + "team"; not "A" + "lthough"). */
function withCap(cap: string, first: string, story: string[]): string {
  const word = /^\p{Ll}+/u.exec(first)?.[0] ?? "";
  if ((cap === "A" || cap === "I") && word.length > 1) {
    const words = story.join(" ").toLowerCase().split(/[^\p{L}]+/u);
    if (words.filter((w) => w === word).length > (story.includes(first) && first.startsWith(word) ? 1 : 0)) return `${cap} ${first}`;
  }
  return cap + first;
}

/** The pictures of the story, each with the lines printed under it, in another size than the body, as caption and credit. */
function pictures(page: PageContent, pageNo: number, rects: readonly (readonly number[])[], lines: readonly Line[], B: number) {
  const mine = page.pictures.filter((p) => p[2] > 0.05 && p[3] > 0.02 && inRects(rects, p[0] + p[2] / 2, p[1] + p[3] / 2));
  const captions = new Set<Line>();
  const list: Picture[] = mine.map((p) => {
    const x0 = p[0] * page.w, x1 = (p[0] + p[2]) * page.w, bottom = (p[1] + p[3]) * page.h;
    let limit = bottom + 24;
    const under: Line[] = [];
    for (const l of [...lines].sort((a, b) => a.y - b.y || a.x - b.x)) {
      if (captions.has(l) || l.y < bottom || l.y > limit || l.x < x0 - 4 || l.x > x1) continue;
      if (Math.abs(l.size / B - 1) < 0.015 || l.size > B * 1.2) continue;
      under.push(l); captions.add(l); limit = l.y + l.size * 1.8;
    }
    const text = under.map((l) => l.text).reduce(glue, "");
    const cut = text.search(/\s*(·|\bPhoto(graph)?\s*:|\bCredit\s*:)/);
    return { page: pageNo, rect: p, caption: (cut < 0 ? text : text.slice(0, cut)).trim(), credit: cut < 0 ? "" : text.slice(cut).replace(/^\s*·\s*/, "").trim() };
  });
  return { list, captions };
}

/** A story over several pages reads as one: a paragraph cut by the page turn is joined up again. */
export function joinArticles(parts: readonly Article[]): Article {
  const out: Article = { deck: "", byline: "", paragraphs: [], pictures: [] };
  for (const a of parts) {
    out.deck ||= a.deck; out.byline ||= a.byline; out.pictures.push(...a.pictures);
    const [first, ...rest] = a.paragraphs;
    if (first === undefined) continue;
    const last = out.paragraphs.at(-1);
    if (last !== undefined && !/[.!?…:”"'’)]$/.test(last)) out.paragraphs[out.paragraphs.length - 1] = glue(last, first);
    else out.paragraphs.push(first);
    out.paragraphs.push(...rest);
  }
  return out;
}

/** Lines in the shape of text.json, for search. */
export function textPageOf(page: PageContent, no: number) {
  return { page: no, w: page.w, h: page.h, lines: linesOf(page.runs).map((l) => ({ x0: l.x, y0: l.y - l.size, x1: l.end, y1: l.y, text: l.text })) };
}
