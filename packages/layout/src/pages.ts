import type { Article, PageDoc, PageItem } from "@epaper/core";
import { PageDocSchema } from "@epaper/core";
import type { LayoutEngine, FitReport } from "./engine.js";
import type { PlanResult, PlannedPage } from "./autoplan.js";
import { dropcapAllowed, type Template } from "./template.js";
import { ptToPx, pxToPt, round } from "./units.js";

/**
 * TYPED NEWSPAPER PAGES. Instead of one grid for every page, each page gets a type chosen from its content, never the same
 * type twice in a row:
 *   front    one dominant lead (big headline, wide photo), a briefs column beside it, two or three secondary stories under it
 *   news     two or three mid-size stories, a briefs strip, one advertisement
 *   city     many small stories: tight headlines, small photos
 *   feature  one picture-led story: large photo, drop cap, pull quote
 * Deterministic and rule-based (no AI, no clock). The page is filled by the SIZE OF ITS PHOTOS: the body text stays at the
 * template's start size (so a later re-fit changes nothing) and the photo ratios are searched until the page is full;
 * inside a row or a column the CSS lets a photo grow, so a short story never leaves a box of empty paper.
 */
export type PageType = "front" | "news" | "city" | "feature";
export interface HouseAd { head: string; sub?: string; body: string[] }
export interface TypedPlanOptions {
  pages?: number;
  date?: string;
  masthead?: string;
  /** Advertisements set as real text. Default: three notices for the paper itself (no invented businesses in somebody's paper). */
  ads?: HouseAd[];
  tagline?: string;
  /** Per article: what this edition prints instead of the feed's own (the article itself is never changed). */
  overrides?: Record<string, ArticleOverride>;
}
export interface ArticleOverride {
  kicker?: string;
  dateline?: string;
  /** A paragraph of the story to print as the pull quote (word for word), and who said it. */
  quote?: string;
  quote_by?: string;
  /** A picture already in the paper's store, with its caption and credit. */
  photo?: { asset_id: string; caption?: string; credit?: string; focal?: [number, number] };
}

/** The articles as this edition sees them: overrides applied to copies, the originals untouched. */
export function applyOverrides(articles: readonly Article[], o: Record<string, ArticleOverride> = {}): Article[] {
  return articles.map((a) => {
    const x = o[a.id];
    if (!x) return a;
    const p = x.photo;
    return {
      ...a,
      ...(x.kicker ? { kicker: x.kicker } : {}),
      ...(x.dateline ? { dateline: x.dateline } : {}),
      ...(p ? { images: [{ asset_id: p.asset_id as never, role: "lead", src: a.images.find((i) => i.asset_id === p.asset_id)?.src ?? `https://picture.invalid/${p.asset_id}`, caption: p.caption ?? null, credit: p.credit ?? null }] } : {}),
    };
  });
}

export const houseAdsFor = (paper: string): HouseAd[] => [
  { head: "Your notice here", sub: `Advertise in ${paper}`, body: ["Shops, clubs and events: this space reaches every reader of today's edition. Ask the front desk about rates."] },
  { head: "Read us every morning", sub: `${paper}, in print and on your phone`, body: ["Tap any story in the e-paper to open it. Subscriptions start any day of the week."] },
  { head: "Got a story?", sub: "The news desk wants to hear it", body: [`Write to the editor of ${paper} with names, a time and a place. Pictures welcome.`] },
];

const words = (a: Article) => a.body.reduce((n, b) => n + b.text.split(/\s+/).filter(Boolean).length, 0);
/** A summary-only story (a feed that sends a line or two): it belongs in a briefs strip, never in a full story slot. */
export const BRIEF_WORDS = 45;
const FEATURE_WORDS = 450;
const isBrief = (a: Article) => !!a.summary_only || words(a) <= BRIEF_WORDS;
const isCity = (a: Article) => /^(city|sport|sports|local|community|town|metro|district)/i.test(a.section);
const isOpinion = (a: Article) => /^(opinion|editorial|comment|column)/i.test(a.section);
const cap = (s: string) => s.replace(/[-_]+/g, " ").replace(/^./u, (c) => c.toUpperCase());
const units = (a: Article) => (isBrief(a) ? 90 : words(a) + 130 + (a.images.length ? 60 : 0));

function order(a: Article, b: Article): number {
  const ha = a.layout_hint?.order, hb = b.layout_hint?.order;
  if (ha != null && hb != null && ha !== hb) return ha - hb;
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.published_at !== b.published_at) return a.published_at < b.published_at ? 1 : -1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export interface PageSpec {
  type: PageType;
  lead?: Article; // front and feature
  stories: Article[]; // secondary / mid / small stories, in page order
  briefs: Article[];
  ad: boolean;
}

/** Share the articles out over typed pages. Pure; the real render decides sizes afterwards. */
export function assignPages(articles: readonly Article[], pages?: number): PageSpec[] {
  const sorted = [...articles].sort(order);
  if (!sorted.length) return [{ type: "front", stories: [], briefs: [], ad: false }];
  const total = sorted.reduce((n, a) => n + units(a), 0);
  const N = Math.max(1, Math.min(pages ?? Math.round(total / 950), sorted.length));
  const left = new Set(sorted);
  const take = (a: Article) => { left.delete(a); return a; };
  const pool = () => sorted.filter((a) => left.has(a));

  const feature = N >= 3 ? pool().filter((a) => !isBrief(a) && words(a) >= FEATURE_WORDS && a.images.length).sort((a, b) => words(b) - words(a))[0] : undefined;
  if (feature) take(feature);

  const score = (a: Article) => a.priority * 1000 + (a.images.length ? 500 : 0) + (isBrief(a) ? -1_000_000 : 0) + (isOpinion(a) ? -3000 : 0) + Math.min(words(a), 400);
  const lead = [...pool()].sort((a, b) => score(b) - score(a))[0] ?? feature;
  if (lead) take(lead);
  const nSec = N === 1 ? 3 : 2;
  const secs = [...pool()].filter((a) => !isBrief(a) && !isOpinion(a)).sort((a, b) => score(b) - score(a)).slice(0, nSec);
  secs.forEach(take);
  // the front's briefs column: summary-only stories first; if there are too few, the shortest stories without a picture
  const briefs = pool().filter(isBrief).slice(0, 3);
  briefs.forEach(take);
  if (briefs.length < 3) {
    // up to three, when the inside pages keep four stories each (a news page needs its mid-size stories AND a briefs strip); stories without a picture first; local ones stay for the city page
    const spare = Math.max(2 - briefs.length, pool().length - 4 * Math.max(0, N - 1 - (feature ? 1 : 0)));
    const short = pool().filter((a) => !isOpinion(a) && words(a) <= 190).sort((a, b) => Number(!!a.images.length) - Number(!!b.images.length) || Number(isCity(a) && !!a.images.length) - Number(isCity(b) && !!b.images.length) || words(a) - words(b));
    for (const a of short.slice(0, Math.max(0, Math.min(3 - briefs.length, spare)))) briefs.push(take(a));
  }
  const front: PageSpec = { type: "front", ...(lead ? { lead } : {}), stories: secs, briefs, ad: false };

  const M = N - 1 - (feature ? 1 : 0);
  const rest = pool();
  const inner: PageSpec[] = [];
  if (M > 0) {
    const load = (f: (a: Article) => boolean) => rest.filter(f).reduce((n, a) => n + units(a), 0);
    const first: PageType = load((a) => !isCity(a)) >= load(isCity) ? "news" : "city";
    const second: PageType = first === "news" ? "city" : "news";
    // alternate news and city, so two neighbours never share a type; the feature page sits after the first of them
    for (let i = 0; i < M; i++) inner.push({ type: i % 2 ? second : first, stories: [], briefs: [], ad: true });
    const loads = inner.map(() => 0);
    const put = (i: number, a: Article) => { if (isBrief(a)) inner[i]!.briefs.push(a); else inner[i]!.stories.push(a); loads[i]! += units(a); take(a); };
    const target = rest.reduce((n, a) => n + units(a), 0) / M;
    for (const a of [...rest].sort((x, y) => units(y) - units(x) || order(x, y))) {
      const want: PageType = isCity(a) ? "city" : "news";
      const ok = inner.map((_, i) => i).filter((i) => inner[i]!.type === want && loads[i]! + units(a) <= target * 1.12);
      const pick = (ok.length ? ok : inner.map((_, i) => i)).sort((x, y) => loads[x]! - loads[y]! || x - y)[0]!;
      put(pick, a);
    }
    for (const p of inner) {
      p.stories.sort(order); p.briefs.sort(order);
      // a news page has two or three mid-size stories; any further short ones become its briefs strip
      if (p.type === "news" && p.stories.length > 3) {
        const keep = [...p.stories].sort((a, b) => Number(!!b.images.length) - Number(!!a.images.length) || words(b) - words(a)).slice(0, p.stories.length >= 5 ? 3 : 2);
        const move = p.stories.filter((a) => !keep.includes(a));
        p.stories = p.stories.filter((a) => keep.includes(a));
        p.briefs.push(...move);
      }
    }
  } else if (rest.length) {
    // no inner news page: what is left joins the front (stories) and the briefs
    for (const a of rest) { (isBrief(a) ? front.briefs : front.stories).push(take(a)); }
  }
  const out: PageSpec[] = [front, ...inner];
  if (feature && lead !== feature) out.splice(Math.min(out.length, 2), 0, { type: "feature", lead: feature, stories: [], briefs: [], ad: true });
  return out.filter((p, i) => i === 0 || p.lead || p.stories.length || p.briefs.length);
}

/** Text columns for a story `span` grid columns wide on a typed page. */
const COLS: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 5 };

/** Row widths for n cells of one band (8 columns). */
export function rowSpans(n: number, variant = 0): number[][] {
  if (n <= 0) return [];
  if (n === 1) return [[8]];
  if (n === 2) return [variant % 2 ? [3, 5] : [5, 3]];
  if (n === 3) return [[[3, 3, 2], [2, 3, 3], [3, 2, 3]][variant % 3]!];
  if (n === 4) return [...rowSpans(2, variant), ...rowSpans(2, variant + 1)];
  const first = n % 3 === 1 ? 2 : n % 3 === 2 ? 2 : 3;
  return [...rowSpans(first, variant), ...rowSpans(n - first, variant + 1)];
}
function briefSpans(n: number): number[] {
  const rows: number[] = [];
  let left = n;
  while (left > 0) {
    const k = left === 5 ? 3 : Math.min(4, left);
    rows.push(...(k === 1 ? [8] : k === 2 ? [4, 4] : k === 3 ? [3, 3, 2] : [2, 2, 2, 2]));
    left -= k;
  }
  return rows;
}

/** Photo shape (width / height) per place on the page: the base, and how far the fill search may take it. */
const SHAPE = {
  lead: { base: 1.75, lo: 1.2, hi: 2.7 },
  feature: { base: 1.45, lo: 0.95, hi: 2.3 },
  second: { base: 1.65, lo: 1.05, hi: 2.6 },
  wide: { base: 1.8, lo: 1.2, hi: 2.8 },
  tall: { base: 1.15, lo: 0.78, hi: 1.9 },
  minor: { base: 1.5, lo: 1.0, hi: 2.5 },
  small: { base: 1.7, lo: 1.15, hi: 2.6 },
} as const;
type Shape = keyof typeof SHAPE;
const ratioFor = (s: Shape, m: number) => round(Math.min(SHAPE[s].hi, Math.max(SHAPE[s].lo, SHAPE[s].base / m)), 3);

interface Built { items: PageItem[]; shapes: Map<string, Shape> }

function storyItem(a: Article, pageNo: number, n: number, span: number, rank: NonNullable<PageItem["rank"]>, t: Template, o: { image?: boolean; kicker?: string; extra?: Partial<PageItem> } = {}): PageItem {
  const brief = rank === "brief";
  const img = o.image === false || brief ? undefined : a.images[0];
  const st = rank === "lead" ? "Story-head-lead" : rank === "second" ? "Story-head-second" : rank === "brief" ? "Story-head-brief" : t.styles.head;
  return {
    id: `it_p${pageNo}n${n}` as never,
    kind: "story",
    article_id: a.id,
    article_rev: a.rev,
    slot: `story_col_span-${span}-${n}`,
    span,
    cols: COLS[span] ?? span,
    hs: 1,
    rank,
    text: {
      kicker: o.kicker ?? a.kicker ?? cap(a.section), head: a.headline, sub: brief ? null : a.subhead ?? null, body: a.body.map((b) => b.text),
      ...(a.byline ? { byline: a.byline } : {}), ...(a.dateline ? { dateline: a.dateline } : {}),
    },
    styles: { head: st, sub: t.styles.sub, body: t.styles.body },
    ...(img ? { image: { asset_id: img.asset_id, ratio: 1.6, cutout: false, focal: [0.5, 0.45] as [number, number] } } : {}),
    ...o.extra,
  };
}

const adItem = (ad: HouseAd, pageNo: number, n: number, span: number, size: "strip" | "quarter" | "column", extra: Partial<PageItem> = {}): PageItem => ({
  id: `it_p${pageNo}ad${n}` as never, kind: "ad", slot: `adverts-${size}`, span, cols: 1,
  text: { kicker: null, head: ad.head, sub: ad.sub ?? null, body: ad.body }, styles: { head: "Ad-head", sub: "Ad-sub", body: "Ad-body" }, ...extra,
});

/** The sentence of a feature that reads best as a pull quote: a quote block of the feed, else a quoted sentence. Never invented. */
export function pullQuote(a: Article, chosen?: string): { quote: string; para: number } | null {
  const fits = (s: string) => { const n = s.split(/\s+/).length; return n >= 7 && n <= 34; };
  // a paragraph of the story picked by hand (some feeds drop the quote marks): it must be there word for word
  const c = chosen ? a.body.findIndex((b) => b.text.trim() === chosen.trim()) : -1;
  if (c >= 0) return { quote: a.body[c]!.text.trim(), para: c };
  const i = a.body.findIndex((b) => b.t === "quote" && fits(b.text));
  if (i >= 0) return { quote: a.body[i]!.text.replace(/^["“\s]+|["”\s]+$/g, ""), para: i };
  for (const b of a.body) {
    const m = /[“"]([^”"]{35,170})[”"]/.exec(b.text);
    if (m && fits(m[1]!)) return { quote: m[1]!.trim(), para: -1 };
  }
  return null;
}

function build(spec: PageSpec, no: number, t: Template, ads: HouseAd[], adNo: number, variant: number, withAd: boolean, quote?: string): Built {
  const items: PageItem[] = [];
  const shapes = new Map<string, Shape>();
  let n = 0;
  const add = (it: PageItem, shape?: Shape) => { items.push(it); if (shape && it.image) shapes.set(it.id, shape); };
  const ad = ads.length ? ads[adNo % ads.length]! : undefined;
  const stripBriefs = (list: Article[]) => {
    const spans = briefSpans(list.length);
    list.forEach((a, i) => add(storyItem(a, no, ++n, spans[i]!, "brief", t, i === 0 ? { kicker: "In brief" } : {})));
  };
  if (spec.type === "front") {
    const lead = spec.lead;
    const rail = spec.briefs.slice(0, 3);
    if (lead) {
      const span = rail.length ? 5 : 8;
      const it = storyItem(lead, no, ++n, span, "lead", t);
      // a summary-only story leads only when there is nothing longer, and then without a drop cap
      if (!isBrief(lead) && dropcapAllowed(lead.body[0]?.text ?? "", t)) it.dropcap = true;
      add(it, "lead");
    }
    rail.forEach((a, i) => add(storyItem(a, no, ++n, lead ? 3 : 8, "brief", t, { ...(i === 0 ? { kicker: "In brief" } : {}), extra: { stack: "rail" } })));
    // a column with fewer than three briefs closes with an advertisement instead of empty paper
    if (lead && rail.length && rail.length < 3 && ad) add(adItem(ad, no, 1, 3, "column", { stack: "rail" }));
    const spans = rowSpans(spec.stories.length, variant).flat();
    spec.stories.forEach((a, i) => add(storyItem(a, no, ++n, spans[i]!, "second", t), spans[i]! >= 5 ? "wide" : "second"));
    stripBriefs(spec.briefs.slice(3));
  } else if (spec.type === "feature") {
    const f = spec.lead!;
    const q = pullQuote(f, quote);
    const it = storyItem(f, no, ++n, 8, "lead", t);
    if (q && q.para >= 0) it.text = { ...it.text!, body: f.body.filter((_, i) => i !== q.para).map((b) => b.text) };
    if (dropcapAllowed(it.text!.body[0] ?? "", t)) it.dropcap = true;
    add(it, "feature");
    // under the story: the pull quote beside the advertisement, or whichever of the two there is
    const showAd = withAd && !!ad;
    if (q) add({ id: `it_p${no}q` as never, kind: "story", slot: "pull-quote", span: showAd ? 4 : 8, cols: 1, hs: 1, rank: "minor", block: "quote", text: { kicker: null, head: q.quote, sub: null, body: [] }, styles: { head: "Story-pullquote", sub: t.styles.sub, body: t.styles.body } });
    if (showAd) add(adItem(ad!, no, 1, q ? 4 : 8, q ? "quarter" : "strip"));
  } else {
    const list = spec.stories;
    const spans = rowSpans(list.length, variant + (spec.type === "news" ? 0 : 0)).flat();
    const widest = spans.indexOf(Math.max(...spans, 0));
    list.forEach((a, i) => {
      const span = spans[i]!;
      const rank = i === widest ? "second" : "minor";
      add(storyItem(a, no, ++n, span, rank, t), spec.type === "city" ? (span >= 5 ? "wide" : i % 2 ? "minor" : "small") : span >= 5 ? "wide" : span <= 2 ? "tall" : "minor");
    });
    // one tinted panel on a news page, never on the first story
    if (spec.type === "news" && items.length > 1) {
      const op = list.findIndex(isOpinion);
      items[op >= 0 ? op : items.length - 1]!.block = "panel";
    }
    stripBriefs(spec.briefs);
    if (withAd && ad) add(adItem(ad, no, 1, 8, spec.type === "city" && list.length < 4 ? "quarter" : "strip"));
  }
  return { items, shapes };
}

/** Head line target per item, from how much headline there is for the width: short ones take one line, long ones in narrow columns three. */
function lineTargets(items: readonly PageItem[]): Map<string, number> {
  const out = new Map<string, number>();
  let brief = 0;
  for (const it of items) {
    if (it.kind === "ad" || it.block === "quote") continue;
    const crowd = [...(it.text?.head ?? "")].length / (it.span ?? 3);
    if (it.rank === "lead") out.set(it.id, 2);
    else if (it.rank === "brief") out.set(it.id, crowd < 11 ? 1 : [2, 3, 2][brief++ % 3]!);
    else out.set(it.id, crowd <= 10 ? 1 : crowd >= 15.5 ? 3 : 2);
  }
  // a page mixes lengths: the most crowded headline under the lead runs to three lines, the roomiest to one
  const rest = items.filter((i) => out.has(i.id) && i.rank !== "lead").map((i) => ({ id: i.id, crowd: [...(i.text?.head ?? "")].length / (i.span ?? 3) })).sort((a, b) => a.crowd - b.crowd);
  if (rest.length > 1) {
    const most = rest[rest.length - 1]!;
    if (![...out.values()].includes(3) && most.crowd > 11) out.set(most.id, 3);
    if (![...out.values()].includes(1) && rest[0]!.crowd < 13) out.set(rest[0]!.id, 1);
  }
  return out;
}

const HS: Record<string, number[]> = {
  lead: [1, 1.08, 0.92, 1.16, 1.25, 0.85, 1.35, 1.5, 1.65],
  second: [1, 0.92, 1.1, 0.84, 1.12, 0.78],
  minor: [1, 0.9, 1.12, 0.82, 1.2, 0.76],
  brief: [1, 0.92, 1.08, 0.86, 1.16, 0.82, 1.24, 0.8, 1.3],
};

export async function planTyped(engine: LayoutEngine, input: readonly Article[], templates: readonly Template[], opts: TypedPlanOptions = {}): Promise<PlanResult> {
  const t0 = Date.now();
  const overrides = opts.overrides ?? {};
  const articles = applyOverrides(input, overrides);
  /** An overridden picture and quote speaker are written on the page itself, so the editor and the exports see them without the overrides. */
  const stamp = (items: PageItem[]): PageItem[] => items.map((it) => {
    const x = it.article_id ? overrides[it.article_id] : undefined;
    if (!x?.photo || !it.image || it.image.asset_id !== x.photo.asset_id) return it;
    return { ...it, image: { ...it.image, ...(x.photo.caption ? { caption: x.photo.caption } : {}), ...(x.photo.credit ? { credit: x.photo.credit } : {}), ...(x.photo.focal ? { focal: x.photo.focal } : {}) } };
  });
  const front = templates.find((t) => t.role === "front") ?? templates[0]!;
  const inner = [...templates].filter((t) => t.role === "inner").sort((a, b) => (a.id < b.id ? -1 : 1))[0] ?? front;
  const paper = opts.masthead?.trim() || front.furniture.masthead;
  const ads = opts.ads ?? houseAdsFor(paper);
  const specs = assignPages(articles, opts.pages);
  const unplaced: string[] = [];
  const reasons: { id: string; reason: string }[] = [];
  let evaluations = 0;

  const sectionLabel = (s: PageSpec): string => {
    if (s.type === "feature") return "The long read";
    const secs = [...new Set([...s.stories, ...s.briefs].map((a) => cap(a.section)))];
    if (s.type === "city") return secs.some((x) => /sport/i.test(x)) && secs.length > 1 ? "City & sport" : secs[0] ?? "City";
    return secs.some((x) => /^news$/i.test(x)) || secs.length > 2 ? "News" : secs.join(" & ") || "News";
  };

  const docOf = (spec: PageSpec, no: number, t: Template, b: Built, furniture: PageDoc["furniture"], px: number, m: number): PageDoc =>
    PageDocSchema.parse({
      page: { no, size: t.size.id, w_mm: t.size.w_mm, h_mm: t.size.h_mm, template: t.id, body_pt: round(pxToPt(px, t), 3), type: spec.type },
      furniture,
      items: b.items.map((it) => (it.image && b.shapes.has(it.id) ? { ...it, image: { ...it.image, ratio: ratioFor(b.shapes.get(it.id)!, m) } } : it)),
      status: "draft",
      rev: 1,
    });

  /** Headlines: give each one the size, nearest to its rank's own, that breaks into its target number of lines. */
  async function headlines(spec: PageSpec, no: number, t: Template, b: Built, furniture: PageDoc["furniture"]): Promise<void> {
    const targets = lineTargets(b.items);
    const best = new Map<string, { hs: number; miss: number }>();
    // the sizes to try for one story: its rank's own, and a few larger ones when it is meant to run to three lines in a narrow column
    const sizes = (it: PageItem) => [...HS[it.rank ?? "minor"]!, ...(targets.get(it.id) === 3 && it.rank !== "lead" && (it.span ?? 3) <= 3 ? [1.28, 1.36, 1.44] : [])];
    for (let step = 0; step < 9; step++) {
      if (step && [...targets.keys()].every((id) => (best.get(id)?.miss ?? 99) < 10)) break;
      const trial: Built = { shapes: b.shapes, items: b.items.map((it) => { if (!targets.has(it.id)) return it; const z = sizes(it); return { ...it, hs: z[step] ?? 1 }; }) };
      await engine.load(docOf(spec, no, t, trial, furniture, t.body.start_px, 1), t, articles);
      evaluations++;
      const lines = await engine.lines();
      for (const [id, want] of targets) {
        const hs = sizes(b.items.find((i) => i.id === id)!)[step];
        if (hs == null) continue;
        const got = lines.filter((l) => l.key === `${id}.head`).length;
        const miss = Math.abs(got - want) * 10 + step;
        if (!best.has(id) || miss < best.get(id)!.miss) best.set(id, { hs, miss });
      }
    }
    b.items = b.items.map((it) => (best.has(it.id) ? { ...it, hs: best.get(it.id)!.hs } : it));
  }

  interface Solved { fit: FitReport; score: number }
  /** Search the photo shapes (then, only if still short, the text size) until the page is full. */
  async function solve(spec: PageSpec, no: number, t: Template, b: Built, furniture: PageDoc["furniture"]): Promise<Solved> {
    const at = async (m: number, px: number) => { evaluations++; return engine.measure(docOf(spec, no, t, b, furniture, px, m), t, articles); };
    const MAX = 0.985;
    const search = async (px: number): Promise<{ r: FitReport; over: boolean }> => {
      let lo = 0.5, hi = 2.4;
      let rl = await at(lo, px);
      if (rl.fill > MAX) return { r: rl, over: rl.fill > 1 };
      const rh = await at(hi, px);
      if (rh.fill <= MAX) return { r: rh, over: false };
      for (let i = 0; i < 7 && rl.fill < 0.972; i++) {
        const mid = (lo + hi) / 2;
        const r = await at(mid, px);
        if (r.fill <= MAX) { lo = mid; rl = r; } else hi = mid;
      }
      return { r: rl, over: false };
    };
    const start = t.body.start_px;
    let res = await search(start);
    if (res.over) {
      // too much for the start size: step the text down (the same loop a later re-fit runs)
      for (let px = start - t.body.step_px; px >= t.body.min_px && res.over; px -= t.body.step_px) {
        const r = await at(0.5, px);
        if (r.fill <= MAX) res = await search(px);
      }
    } else {
      // still short with the tallest photos: slightly larger text (a quarter step at a time), never past 14.5 px unless the page is really empty
      for (let px = start + t.body.step_px; px <= Math.min(t.body.max_px, 15.5) && res.r.fill < (px <= start + 1.5 ? 0.955 : 0.9); px += t.body.step_px * 2) {
        const next = await search(px);
        if (next.over) break;
        if (next.r.fill > res.r.fill) res = next;
      }
    }
    // still a gap under a page with a shallow advertisement: take the deeper standard size
    if (res.r.fill < 0.945 && b.items.some((i) => i.slot === "adverts-strip")) {
      const shallow = b.items;
      b.items = shallow.map((i) => (i.slot === "adverts-strip" ? { ...i, slot: "adverts-quarter" } : i));
      const deeper = await search(start);
      if (!deeper.over && deeper.r.fill > res.r.fill) res = deeper;
      else b.items = shallow;
    }
    const f = res.r;
    // photos the rows had to pull into a narrow strip: a good arrangement needs none
    const snap = await engine.snapshot("ed_typed", [{ doc: f.doc, template: t }], articles);
    const stretched = snap.pages[0]!.frames.filter((x) => x.role === "image" && x.w > 0 && x.h > 0).reduce((n, x) => n + Math.max(0, 0.9 - x.w / x.h) * 30, 0);
    const score = stretched + (f.fill > 1 ? 100 + f.fill : 0) + Math.max(0, 0.9 - f.fill) * 100 + (f.hole_pct ?? 0) + Math.abs(f.body_px - start) * 1.5;
    return { fit: f, score };
  }

  async function planPage(spec: PageSpec, no: number, furniture: PageDoc["furniture"]): Promise<PlannedPage> {
    const t = spec.type === "front" ? front : inner;
    for (;;) {
      let best: { s: Solved; spec: PageSpec } | null = null;
      // a few arrangements: row widths, and which stories share a row
      const orders = [[...spec.stories].sort((a, b) => words(b) - words(a)), spec.stories];
      if (spec.stories.length > 3) { const s = [...spec.stories].sort((a, b) => words(b) - words(a)); orders.push([s[0]!, s[s.length - 1]!, ...s.slice(1, -1)]); }
      const seen = new Set<string>();
      for (const stories of orders) {
        for (let variant = 0; variant < (stories.length > 1 ? 3 : 1); variant++) {
          for (const withAd of spec.ad ? [true, false] : [false]) {
            const key = `${stories.map((a) => a.id).join()}|${variant}|${withAd}`;
            if (seen.has(key) || (best && !withAd && best.s.fit.fill <= 1 && spec.ad)) continue;
            seen.add(key);
            const sp = { ...spec, stories };
            const b = build(sp, no, t, ads, no < 2 ? ads.length - 1 : no - 2, variant, withAd, sp.lead ? overrides[sp.lead.id]?.quote : undefined);
            const by = sp.lead ? overrides[sp.lead.id]?.quote_by : undefined;
            b.items = stamp(b.items).map((it) => (by && it.block === "quote" ? { ...it, text: { ...it.text!, sub: by } } : it));
            await headlines(sp, no, t, b, furniture);
            const s = await solve(sp, no, t, b, furniture);
            if (!best || s.score < best.s.score - 1e-9) best = { s, spec: sp };
            if (s.score < 4 || seen.size >= 6) break;
          }
          if (best && (best.s.score < 4 || seen.size >= 6)) break;
        }
        if (best && (best.s.score < 4 || seen.size >= 6)) break;
      }
      const win = best!;
      if (win.s.fit.fill <= 1) {
        const ids = [win.spec.lead, ...win.spec.stories, ...win.spec.briefs].filter(Boolean).map((a) => a!.id);
        return { doc: win.s.fit.doc, template: t, fit: win.s.fit, articles: ids };
      }
      // nothing fits: the least important story leaves the page, and is reported
      const out = spec.briefs.length ? spec.briefs[spec.briefs.length - 1]! : spec.stories.length ? spec.stories[spec.stories.length - 1]! : spec.lead!;
      unplaced.push(out.id);
      reasons.push({ id: out.id, reason: `"${out.headline}" did not fit on page ${no}.` });
      spec = { ...spec, briefs: spec.briefs.filter((a) => a !== out), stories: spec.stories.filter((a) => a !== out), ...(spec.lead === out ? { lead: undefined } : {}) } as PageSpec;
      if (!spec.lead && !spec.stories.length && !spec.briefs.length) return { doc: win.s.fit.doc, template: t, fit: win.s.fit, articles: [] };
    }
  }

  const date = opts.date ?? front.furniture.strip[1];
  const N = specs.length;
  const planned: PlannedPage[] = new Array(N);
  for (let i = 1; i < N; i++) {
    const spec = specs[i]!;
    planned[i] = await planPage(spec, i + 1, { masthead: paper, tagline: "", strip: [sectionLabel(spec), date, `PAGE ${i + 1}`] });
  }
  // the front is planned last, so its teasers name the real inside pages
  const short = (s: string, max: number) => { if (s.length <= max) return s; const w = s.slice(0, max).split(" "); w.pop(); return w.join(" ").replace(/\s+(of|the|a|an|and|to|for|in|on|at|as|its)$/i, "") + "…"; };
  const teasers = specs.slice(1).map((s, k) => {
    const a = s.lead ?? s.stories[0] ?? s.briefs[0];
    return a ? `${short(a.headline, 30)} · P${k + 2}` : "";
  }).filter(Boolean).slice(0, 3);
  const featureAt = specs.findIndex((s) => s.type === "feature");
  const ears = [featureAt > 0 ? `The long read: page ${featureAt + 1}` : `Today: ${articles.length - unplaced.length} stories`, `${N} ${N === 1 ? "page" : "pages"} today`];
  planned[0] = await planPage(specs[0]!, 1, { masthead: paper, tagline: opts.tagline ?? front.furniture.tagline, strip: ["Today's edition", date, "PAGE 1"], ears, teasers });

  return { pages: planned, unplaced, unplaced_reasons: reasons, evaluations, elapsed_ms: Date.now() - t0 };
}

/** Pictures the pages use that belong to none of the articles (uploaded to the paper, or chosen for one edition). */
export function loosePictures(docs: readonly Pick<PageDoc, "items">[], articles: readonly Article[]): string[] {
  const have = new Set(articles.flatMap((a) => a.images.map((i) => i.asset_id as string)));
  return [...new Set(docs.flatMap((d) => d.items.map((i) => i.image?.asset_id as string | undefined).filter((x): x is string => !!x && !have.has(x))))];
}

/** The body size of a stored page in canvas px (handy for reports). */
export const typedBodyPx = (doc: PageDoc, t: Template) => round(ptToPx(doc.page.body_pt, t), 2);
