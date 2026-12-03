import type { Article, PageDoc, PageItem } from "@epaper/core";
import { PageDocSchema, pageCountText } from "@epaper/core";
import { order, partitionQueue, type AutoPlanOptions, type PlanResult, type PlannedPage } from "./autoplan.js";
import type { FitReport, LayoutEngine } from "./engine.js";
import { editionLabel, labelsOf, pageLabel } from "./sections.js";
import { checkShortStories } from "./short-check.js";
import { SHORT_WORDS, isSourcePara, shortColumns, storyWords } from "./short.js";
import { dropcapAllowed, isRuled, type Template } from "./template.js";
import { estimateHeight } from "./tiers.js";
import { pxToPt, round } from "./units.js";

/**
 * AUTO-PLAN FOR EDITIONS WITH SHORT STORIES. Rules only (no AI, no clock, no randomness).
 *  - a long story anchors a page; short ones are set as briefs columns and strips, one photo per group, on the biggest;
 *  - an edition with only short stories leads each page with a short story and a large photo, and takes fewer pages;
 *  - every page gets a shape (page.layout); two pages in a row never get shapes of the same family;
 *  - headlines step down by rank, the lead's never over two lines;
 *  - a page is filled by the height of its photos (and, when still short, larger short-story text); the page text stays at
 *    the template's start size unless it has to shrink, so a later re-fit changes nothing;
 *  - the page count is the one at which every page comes out full; what cannot be placed is reported, never dropped silently.
 */
export type Layout = NonNullable<PageDoc["page"]["layout"]>;
export const layoutFamily = (l: Layout): string => (l === "lead-rail" || l === "rail-lead" ? "rail" : l === "pair" || l === "pair-mirror" ? "pair" : l);

export function usesShortLayout(articles: readonly Article[], templates: readonly Template[], opts: AutoPlanOptions): boolean {
  return templates.some((t) => isRuled(t) && t.finish?.short_stories) && !opts.sectionPages?.length && opts.bySection !== true && !opts.ads?.length
    && !articles.some((a) => a.layout_hint) && articles.some(isShort);
}

const paras = (a: Article) => a.body.map((b) => b.text);
const words = (a: Article) => storyWords(paras(a));
const isShort = (a: Article) => words(a) < SHORT_WORDS;

interface Shape { base: number; lo: number; hi: number }
const SHAPES = {
  leadWide: { base: 1.9, lo: 1.2, hi: 3.2 },
  lead: { base: 1.65, lo: 1.15, hi: 3.0 },
  leadShort: { base: 1.5, lo: 0.95, hi: 2.4 },
  second: { base: 1.6, lo: 0.95, hi: 2.8 },
} as const;

interface Spec { lead: Article; others: Article[]; shorts: Article[] }
interface Built { items: PageItem[]; shapes: Map<string, Shape> }

/** Text columns of a long story `span` grid columns wide: never narrower than about 250 px. */
const longColumns = (span: number) => (span >= 8 ? 5 : span >= 6 ? 4 : span >= 5 ? 3 : span >= 3 ? 2 : 1);
const SECOND_SPANS: Record<number, number[]> = { 1: [8], 2: [4, 4], 3: [3, 3, 2], 4: [4, 4, 4, 4], 5: [3, 3, 2, 4, 4], 6: [3, 3, 2, 3, 3, 2] };
const secondSpans = (n: number) => SECOND_SPANS[n] ?? Array.from({ length: n }, (_, i) => (i === n - 1 && n % 2 ? 8 : 4));

function builder(no: number, t: Template, width: ReadonlyMap<string, number>) {
  const out: Built = { items: [], shapes: new Map() };
  let n = 0, groups = 0;
  const add = (a: Article, o: { span: number; rank: NonNullable<PageItem["rank"]>; shape?: Shape; group?: string; lane?: number; boxed?: boolean; laneSpan?: number }) => {
    const id = `it_p${no}n${++n}`;
    const short = isShort(a);
    const text = paras(a);
    const label = a.kicker ?? labelsOf(a)[0] ?? null;
    // a source name under the headline says nothing that the credit line at the end of the story does not already say
    const last = text[text.length - 1] ?? "";
    const byline = a.byline && !(short && text.length > 1 && isSourcePara(last) && last.toLowerCase().includes(a.byline.toLowerCase())) ? a.byline : null;
    const bs = !short ? undefined : o.rank === "lead" ? 1.5 : o.rank === "second" ? 1.12 : undefined;
    const img = o.shape ? a.images[0] : undefined;
    const item: PageItem = {
      id: id as never, kind: "story", article_id: a.id, article_rev: a.rev, slot: `story_col_span-${o.span}-${n}`, span: o.span,
      cols: short ? shortColumns(words(a), o.laneSpan ?? o.span, 2) : longColumns(o.span), hs: 1, rank: o.rank,
      text: { kicker: label, head: a.headline, sub: o.rank === "brief" ? null : a.subhead ?? null, body: text, ...(byline ? { byline } : {}), ...(a.dateline ? { dateline: a.dateline } : {}) },
      styles: {
        head: o.rank === "lead" ? "Story-head-lead" : o.rank === "second" ? "Story-head-second" : "Story-head-brief",
        sub: t.styles.sub, body: o.rank === "brief" ? "Story-body-brief" : t.styles.body,
      },
      ...(o.group ? { group: o.group, lane: o.lane ?? 0 } : {}), ...(o.boxed ? { boxed: true } : {}), ...(bs ? { bs } : {}),
      ...(img ? { image: { asset_id: img.asset_id, ratio: o.shape!.base, cutout: false, focal: [0.5, 0.4] as [number, number] } } : {}),
    };
    if (o.rank === "lead" && !short && dropcapAllowed(text[0] ?? "", t)) item.dropcap = true;
    out.items.push(item);
    if (img) out.shapes.set(id, o.shape!);
  };
  /** A briefs group: a column (one lane) or a strip. One photo only, on the biggest story, which opens the group. */
  const group = (list: readonly Article[], span: number, boxed: boolean, photo = true) => {
    if (!list.length) return;
    const key = `p${no}g${++groups}`;
    const most = Math.max(1, Math.min(list.length, Math.floor(span / 2)));
    const pictured = list.filter((a) => photo && a.images.length).sort((a, b) => words(b) - words(a) || (width.get(b.id) ?? 0) - (width.get(a.id) ?? 0) || order(a, b))[0];
    // stories of one category sit together, the pictured story's first, so each category is named once per run
    const cat = (a: Article) => a.kicker ?? labelsOf(a)[0] ?? "";
    const cats = [...new Set([...(pictured ? [pictured] : []), ...list].map(cat))];
    const rest = list.filter((a) => a !== pictured).sort((a, b) => cats.indexOf(cat(a)) - cats.indexOf(cat(b)));
    const ordered = pictured ? [pictured, ...rest] : rest;
    // the number of lanes, and the photo's height, that bring the lanes most nearly level (an uneven strip leaves paper
    // under its short lanes)
    let plan: { lanes: number; ends: number[]; ratio: number; cost: number } | null = null;
    for (let lanes = most; lanes >= Math.min(2, most); lanes--) {
      const lanePx = (span / lanes) * 180;
      const text = ordered.map((a) => 110 + Math.ceil((words(a) * 6.3 * 6.3) / lanePx) * 21);
      const units = ordered.map((a, i) => text[i]! + (a === pictured ? lanePx / 1.7 + 35 : 0));
      const ends = partitionQueue(units, ordered.map((a) => a.id), lanes, new Array<number>(lanes).fill(1));
      const sum = (i: number) => units.slice(i ? ends[i - 1] : 0, ends[i]).reduce((x, y) => x + y, 0);
      const sums = ends.map((_, i) => sum(i));
      let ratio = 1.7;
      // a strip's photo that has its lane to itself is cut as tall as the other lanes need
      if (pictured && lanes > 1 && ends[0] === 1) {
        const want = Math.max(...sums.slice(1)) - text[0]! - 35;
        const h = Math.min(lanePx / 1.45, Math.max(lanePx / 2.4, want));
        ratio = round(lanePx / h, 2);
        sums[0] = text[0]! + 35 + h;
      }
      const top = Math.max(...sums);
      const slack = sums.reduce((n, v) => n + top - v, 0) / (top * lanes);
      const cost = top * (1 + slack);
      if (!plan || cost < plan.cost * 0.97) plan = { lanes, ends, ratio, cost };
    }
    const { lanes, ends, ratio } = plan!;
    const photoShape: Shape = { base: ratio, lo: ratio, hi: ratio };
    const laneSpan = Math.floor(span / lanes);
    ordered.forEach((a, i) => {
      add(a, { span, laneSpan, rank: "brief", group: key, lane: ends.findIndex((e) => i < e), ...(a === pictured ? { shape: photoShape } : {}), ...(boxed && i === 0 ? { boxed: true } : {}) });
    });
  };
  const seconds = (list: readonly Article[]) => {
    const spans = secondSpans(list.length);
    const inOrder = [...list];
    // the narrow place in a row of three goes to the shortest headline
    for (let from = 0; from + 2 < inOrder.length; from += 3) {
      if (spans[from + 2] !== 2) continue;
      const row = inOrder.slice(from, from + 3);
      const least = row.reduce((x, y) => (y.headline.length < x.headline.length ? y : x));
      inOrder.splice(from, 3, ...row.filter((a) => a !== least), least);
    }
    inOrder.forEach((a, i) => add(a, { span: spans[i]!, rank: "second", shape: SHAPES.second }));
  };
  return { out, add, group, seconds };
}

/** The items of one page in one shape, or null when the page's content does not suit it. `k` varies how many briefs sit beside the lead. */
function arrange(spec: Spec, layout: Layout, no: number, t: Template, width: ReadonlyMap<string, number>, k: number): Built | null {
  const b = builder(no, t, width);
  const { lead } = spec;
  const others = [...spec.others];
  let shorts = [...spec.shorts];
  const leadShort = isShort(lead);
  const addLead = (span: number) => b.add(lead, { span, rank: "lead", shape: leadShort ? SHAPES.leadShort : span >= 8 ? SHAPES.leadWide : SHAPES.lead });
  /** with plenty of short stories and no long one beside the lead, the best-pictured ones are promoted to stories with photos */
  const promote = (want: number) => {
    const pick = shorts.filter((a) => a.images.length).sort((a, b2) => (width.get(b2.id) ?? 0) - (width.get(a.id) ?? 0) || words(b2) - words(a) || order(a, b2)).slice(0, want);
    shorts = shorts.filter((a) => !pick.includes(a));
    return pick.sort(order);
  };
  // two or three short stories across the page go without a photo: one pictured lane would leave the others short of it
  const strip = (list: readonly Article[]) => b.group(list, 8, false, list.length >= 4);
  if (layout === "lead-rail" || layout === "rail-lead") {
    if (!shorts.length) return null;
    const below = others.length ? others : leadShort && shorts.length >= 5 ? promote(3) : [];
    let n = Math.max(1, Math.min(shorts.length, k));
    if (shorts.length - n === 1) n = shorts.length;
    const rail = shorts.slice(0, n), rest = shorts.slice(n);
    if (layout === "rail-lead") b.group(rail, 2, true);
    addLead(6);
    if (layout === "lead-rail") b.group(rail, 2, true);
    b.seconds(below);
    strip(rest);
  } else if (layout === "pair" || layout === "pair-mirror") {
    let partner: Article | undefined, column: Article[] = [];
    if (others.length) partner = others.shift();
    else if (shorts.length >= 2) { const n = Math.max(1, Math.min(shorts.length, k)); column = shorts.slice(0, shorts.length - n === 1 ? shorts.length : n); shorts = shorts.slice(column.length); }
    else return null;
    const side = () => { if (partner) b.add(partner, { span: 3, rank: "second", shape: SHAPES.second }); else b.group(column, 3, true); };
    if (layout === "pair-mirror") side();
    addLead(5);
    if (layout === "pair") side();
    const below = others.length ? others : leadShort && shorts.length >= 5 ? promote(3) : [];
    if (shorts.length === 1) below.push(shorts.shift()!);
    b.seconds(below);
    strip(shorts);
  } else if (layout === "lead-wide" || layout === "picture-top") {
    addLead(8);
    const below = others.length ? others : leadShort || shorts.length >= 7 ? promote(Math.min(3, Math.max(0, shorts.length - 4))) : [];
    // a few short stories on a page a short story leads become stories of their own
    if (leadShort && shorts.length < 4) below.push(...shorts.splice(0));
    if (shorts.length === 1) below.push(shorts.shift()!);
    b.seconds(below);
    strip(shorts);
  } else {
    if (shorts.length < 4) return null;
    const below = others.length ? others : [];
    strip(shorts);
    addLead(8);
    b.seconds(below);
  }
  return b.out;
}

const HEAD_SIZES = { lead: [1.12, 1.02, 0.94, 0.86, 0.79, 0.72, 0.66], second: [1, 0.9, 0.82, 0.75] } as const;
const MAX_LINES = { lead: 2, second: 3 } as const;

export async function planShort(engine: LayoutEngine, articles: readonly Article[], templates: readonly Template[], opts: AutoPlanOptions = {}): Promise<PlanResult> {
  const t0 = Date.now();
  const front = templates.find((t) => t.role === "front") ?? templates[0]!;
  const inner = [...templates].filter((t) => t.role === "inner").sort((a, b) => (a.id < b.id ? -1 : 1))[0] ?? front;
  const sorted = [...articles].sort(order);
  const w = await engine.imageWidths(sorted.map((a) => a.images[0]?.src ?? ""));
  const width = new Map(sorted.map((a, i) => [a.id as string, w[i]!]));
  const sharp = (a: Article) => width.get(a.id) ?? 0;
  const longs = sorted.filter((a) => !isShort(a));
  const shorts = sorted.filter(isShort);
  const unitsOf = (a: Article) => (isShort(a) ? words(a) + 50 : words(a) + 170);
  const total = sorted.reduce((n, a) => n + unitsOf(a), 0);
  const max = Math.max(1, Math.min(opts.pages ?? 8, sorted.length));
  const guess = Math.max(1, Math.min(max, Math.round(total / 1300)));
  let evaluations = 0;

  /** Leads: the highest priority first; among equals, the sharpest picture, then the fuller story. */
  const leadOrder = (list: readonly Article[]) => [...list].sort((a, b) => b.priority - a.priority || Number(!!b.images.length) - Number(!!a.images.length) || Math.round(sharp(b) / 200) - Math.round(sharp(a) / 200) || Number(words(b) > 40) - Number(words(a) > 40) || order(a, b));

  type Mode = "front" | "even" | "light";
  function share(P: number, mode: Mode): Spec[] {
    const anchors = [...longs];
    if (anchors.length) { const first = leadOrder(anchors)[0]!; anchors.splice(anchors.indexOf(first), 1); anchors.unshift(first); }
    const pages: { anchors: Article[]; shorts: Article[]; load: number }[] = Array.from({ length: P }, (_, i) => ({ anchors: [], shorts: [], load: i === 0 ? 200 : 0 }));
    const least = () => pages.reduce((best, p) => (p.load < best.load ? p : best), pages[0]!);
    anchors.forEach((a, i) => { const p = i < P ? pages[i]! : least(); p.anchors.push(a); p.load += unitsOf(a); });
    const rest = [...shorts];
    const shortLed = new Set<number>();
    pages.forEach((p, i) => {
      if (p.anchors.length || !rest.length) return;
      const lead = leadOrder(rest)[0]!;
      rest.splice(rest.indexOf(lead), 1);
      p.anchors.push(lead); p.load += unitsOf(lead) + 450; shortLed.add(i);
    });
    // Beside long copy, short stories are only any use in numbers (a column of them is as tall as the story it stands by): they
    // go in bunches of about six to as few pages as that makes, the front page first or the pages with the least long copy first.
    const long = pages.map((_, i) => i).filter((i) => !shortLed.has(i) && pages[i]!.anchors.length);
    if (mode === "light") long.sort((a, b) => pages[a]!.load - pages[b]!.load || a - b);
    const takers = [...long.slice(0, shortLed.size ? Math.floor(rest.length / 9) : Math.max(1, Math.floor(rest.length / 6))), ...shortLed].sort((a, b) => a - b);
    // or every page takes a few, as a strip under its long story
    spread((mode === "even" ? pages.map((_, i) => i) : takers).map((i) => pages[i]!), rest);
    return pages.filter((p) => p.anchors.length).map((p) => ({ lead: p.anchors[0]!, others: p.anchors.slice(1), shorts: p.shorts.sort(order) }));
  }

  /** Short stories shared between the pages that take them, the pages with less copy getting more. In priority order. */
  function spread(pages: { shorts: Article[]; load: number }[], rest: readonly Article[]): void {
    if (!pages.length || !rest.length) return;
    const count = new Array<number>(pages.length).fill(0);
    for (let left = rest.length; left > 0; left--) {
      let best = 0;
      const room = (i: number) => Math.max(250, 2100 - pages[i]!.load) / (count[i]! + 1);
      for (let i = 1; i < pages.length; i++) if (room(i) > room(best) + 1e-9) best = i;
      count[best]!++;
    }
    let at = 0;
    pages.forEach((p, i) => { p.shorts.push(...rest.slice(at, at + count[i]!)); at += count[i]!; });
  }

  const docOf = (no: number, t: Template, layout: Layout, items: PageItem[], strip: [string, string, string], px: number): PageDoc =>
    PageDocSchema.parse({
      page: { no, size: t.size.id, w_mm: t.size.w_mm, h_mm: t.size.h_mm, template: t.id, body_pt: round(pxToPt(px, t), 3), layout },
      furniture: { masthead: opts.masthead?.trim() || t.furniture.masthead, tagline: t.furniture.tagline, strip },
      items, status: "draft", rev: 1,
    });

  /** Each headline gets the largest size of its rank that stays within the rank's number of lines. */
  async function headlines(doc: PageDoc, t: Template): Promise<PageDoc> {
    const want = doc.items.filter((i) => i.rank === "lead" || i.rank === "second");
    const chosen = new Map<string, number>();
    await engine.load(doc, t, articles);
    evaluations++;
    for (let step = 0; step < HEAD_SIZES.lead.length && chosen.size < want.length; step++) {
      const trial = Object.fromEntries(want.filter((i) => !chosen.has(i.id)).map((i) => { const z = HEAD_SIZES[i.rank as "lead" | "second"]; return [i.id as string, z[Math.min(step, z.length - 1)]!]; }));
      const lines = await engine.headLines(trial);
      for (const i of want) {
        if (chosen.has(i.id)) continue;
        const rank = i.rank as "lead" | "second";
        if (lines[i.id]! <= MAX_LINES[rank] || step >= HEAD_SIZES[rank].length - 1) chosen.set(i.id, trial[i.id]!);
      }
    }
    return { ...doc, items: doc.items.map((i) => (chosen.has(i.id) ? { ...i, hs: chosen.get(i.id)! } : i)) };
  }

  interface Solved { fit: FitReport; score: number; broken: string[] }
  const brokenStories = async (): Promise<string[]> => (await engine.storyLines()).filter((s) => checkShortStories([s]).problems.length).map((s) => s.item);

  async function solve(doc0: PageDoc, b: Built, t: Template): Promise<Solved> {
    const start = t.body.start_px;
    const ratios = (m: number) => Object.fromEntries([...b.shapes].map(([id, s]) => [id, round(Math.min(s.hi, Math.max(s.lo, s.base / m)), 3)]));
    const withRatios = (d: PageDoc, m: number): PageDoc => { const r = ratios(m); return { ...d, items: d.items.map((i) => (i.image && r[i.id] ? { ...i, image: { ...i.image, ratio: r[i.id]! } } : i)) }; };
    const MAX = 0.993;
    const LO = 0.45, HI = 2.4;
    let best: { doc: PageDoc; fill: number } | null = null;
    // larger short-story text is the second way to fill a page, after taller photos
    for (const grow of [1, 1.12, 1.28]) {
      const doc = grow === 1 ? doc0 : { ...doc0, items: doc0.items.map((i) => (i.text && storyWords(i.text.body) < SHORT_WORDS ? { ...i, bs: round(Math.min(2, (i.bs ?? 1) * grow), 2) } : i)) };
      if (grow !== 1 && !doc.items.some((i, n) => i.bs !== doc0.items[n]!.bs)) break;
      await engine.load(doc, t, articles);
      evaluations++;
      const at = async (m: number, px: number) => (await engine.probe(doc, t, ratios(m), px)).fill;
      let px = start;
      let fill = await at(LO, px);
      while (px > t.body.min_px && fill > MAX) { px = round(px - t.body.step_px, 2); fill = await at(LO, px); }
      let m = LO;
      if (fill <= MAX) {
        const top = await at(HI, px);
        if (top <= MAX) { m = HI; fill = top; }
        else { let lo = LO, hi = HI; for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; const f = await at(mid, px); if (f <= MAX) { lo = mid; m = mid; fill = f; } else hi = mid; } }
      }
      if (!best || (fill <= 1 && (best.fill > 1 || fill > best.fill + 0.005))) best = { doc: withRatios(doc, m), fill };
      if (fill >= 0.95 || px < start) break;
    }
    const fit = await engine.fit(best!.doc, t, articles);
    const shape = await engine.probe(fit.doc, t, {}, fit.body_px);
    const broken = await brokenStories();
    evaluations++;
    const score = fit.overflow ? 1000 + fit.fill : Math.max(0, 0.94 - fit.fill) * 300 + (fit.hole_pct ?? 0) * 2.5 + (start - fit.body_px) * 6 + shape.cut + shape.wide * 3 + broken.length * 12;
    return { fit, score, broken };
  }

  /**
   * At least five words on every line of a short story (see short-check.ts). Where a story breaks that rule, its own text is
   * set a few percent larger: another size breaks the lines differently. Never smaller than the page text.
   */
  async function fiveWords(s: Solved, t: Template): Promise<FitReport> {
    let cur = { fit: s.fit, bad: s.broken };
    for (const factor of [1.025, 1.05, 0.975, 1.08, 1.11]) {
      if (!cur.bad.length) break;
      const items = cur.fit.doc.items.map((i) => (cur.bad.includes(i.id) ? { ...i, bs: round(Math.min(2, Math.max(1, (i.bs ?? 1) * factor)), 3) } : i));
      if (items.every((i, n) => i.bs === cur.fit.doc.items[n]!.bs)) continue;
      const fit = await engine.fit({ ...cur.fit.doc, items }, t, articles);
      const bad = await brokenStories();
      evaluations++;
      if (!fit.overflow && bad.length < cur.bad.length) cur = { fit, bad };
    }
    return cur.fit;
  }

  /** A story's category above its headline, but not where it only repeats the page's own label or the story above it in the group. */
  const kickers = (items: PageItem[], label: string | null): PageItem[] =>
    items.map((i, n) => {
      const k = i.text?.kicker;
      const above = items[n - 1];
      const repeats = !!k && (k === label || (!!i.group && above?.group === i.group && above.lane === i.lane && above.article_id && labelOf.get(above.article_id) === k));
      return repeats ? { ...i, text: { ...i.text!, kicker: null } } : i;
    });
  const labelOf = new Map(sorted.map((a) => [a.id as string, a.kicker ?? labelsOf(a)[0] ?? null]));

  interface Done { page: PlannedPage; score: number; layout: Layout; solved: Solved }
  const cache = new Map<string, Solved>();
  async function planPage(spec: Spec, no: number, P: number, previous: Layout | null, label: string): Promise<Done | null> {
    const t = no === 1 ? front : inner;
    const date = opts.date ?? t.furniture.strip[1];
    const strip: [string, string, string] = no === 1 ? [editionLabel(opts.edition), date, pageCountText(P)] : [label, date, `${t.furniture.page_label ?? "PAGE"} ${no}`];
    const base: Layout[] = ["rail-lead", "lead-wide", "pair-mirror", "picture-top", "lead-rail", "strip-top", "pair"];
    const turn = (no - 2) % base.length;
    const prefs: Layout[] = no === 1 ? ["lead-rail", "pair", "lead-wide", "rail-lead", "strip-top"] : [...base.slice(turn), ...base.slice(0, turn)];
    // how many briefs stand beside the lead: about as many as its height holds
    const beside = Math.max(1, Math.round((estimateHeight(spec.lead, 6, t, 1, 1.7) - 150) / 170));
    let best: Done | null = null;
    let tried = 0;
    for (const layout of prefs) {
      if (previous && layoutFamily(layout) === layoutFamily(previous)) continue;
      const ks = layout.includes("rail") || layout.startsWith("pair") ? [beside, beside - 2, beside + 2] : [0];
      const seen = new Set<string>();
      let any = false;
      for (const k of ks) {
        const b = arrange(spec, layout, no, t, width, k);
        if (!b) break;
        const sig = b.items.map((i) => `${i.article_id}:${i.span}:${i.group ?? ""}:${i.lane ?? ""}`).join();
        if (seen.has(sig)) continue;
        seen.add(sig); any = true;
        const key = `${no}|${layout}|${strip[0]}|${strip[2]}|${sig}`;
        let s = cache.get(key);
        if (!s) { const doc = await headlines(docOf(no, t, layout, kickers(b.items, no === 1 ? null : label), strip, t.body.start_px), t); s = await solve(doc, b, t); cache.set(key, s); }
        // the earlier shapes in the page's own order are preferred a little
        const score = s.score + tried * 0.4;
        if (!best || score < best.score) best = { page: { doc: s.fit.doc, template: t, fit: s.fit, articles: s.fit.doc.items.map((i) => i.article_id!) }, score, layout, solved: s };
        if (s.score < 10) break;
      }
      if (any) tried++;
      if (best && (best.score < 12 || tried >= 3)) break;
    }
    if (best?.solved.broken.length) {
      const fit = await fiveWords(best.solved, t);
      best = { ...best, page: { ...best.page, doc: fit.doc, fit } };
    }
    return best;
  }

  interface Plan { pages: PlannedPage[]; unplaced: string[]; reasons: { id: string; reason: string }[]; cost: number; good: boolean }
  async function planAll(P: number, mode: Mode): Promise<Plan> {
    const specs = share(P, mode);
    const N = specs.length;
    const pages: PlannedPage[] = [];
    const unplaced: string[] = [];
    const reasons: { id: string; reason: string }[] = [];
    let previous: Layout | null = null;
    let label = null as string | null;
    let cost = 0;
    for (let i = 0; i < N; i++) {
      let spec = specs[i]!;
      const here = [spec.lead, ...spec.others, ...spec.shorts];
      const name: string = i === 0 ? "" : pageLabel(here, label, isShort(spec.lead));
      if (i) label = name;
      let done: Done | null;
      let eased = 0;
      for (;;) {
        done = await planPage(spec, i + 1, N, previous, name);
        // a page that only fits in small type hands a short story to the next page instead, twice at most
        const tight = !!done && !done.page.fit.overflow && done.page.fit.body_px < done.page.template.body.start_px - 0.75 && !!specs[i + 1] && spec.shorts.length > 2 && eased < 2;
        if (tight) { eased++; const out = spec.shorts[spec.shorts.length - 1]!; spec = { ...spec, shorts: spec.shorts.slice(0, -1) }; specs[i + 1]!.shorts.push(out); specs[i + 1]!.shorts.sort(order); continue; }
        if (done && !done.page.fit.overflow) break;
        if (P < guess) return { pages: [], unplaced: [], reasons: [], cost: Infinity, good: false };
        // too much for the page: the last short story (else the last other one) moves on
        const out = spec.shorts[spec.shorts.length - 1] ?? spec.others[spec.others.length - 1];
        if (!out) {
          unplaced.push(spec.lead.id);
          reasons.push({ id: spec.lead.id, reason: `"${spec.lead.headline}" is too long for a page, even alone at the smallest text size. Cut it or run it over two pages.` });
          done = null;
          break;
        }
        spec = { ...spec, shorts: spec.shorts.filter((a) => a !== out), others: spec.others.filter((a) => a !== out) };
        const next = specs[i + 1];
        if (next) (isShort(out) ? next.shorts : next.others).push(out);
        else { unplaced.push(out.id); reasons.push({ id: out.id, reason: `"${out.headline}" did not fit on the pages of this edition.` }); }
      }
      if (!done) continue;
      // one page fewer than the estimate is only worth having with comfortable type: give the try up at the first page that has none
      if (P < guess && done.page.fit.body_px < done.page.template.body.start_px - 1.5) return { pages: [], unplaced: [], reasons: [], cost: Infinity, good: false };
      pages.push(done.page);
      previous = done.layout;
      cost += done.score;
    }
    // a page that had to be given up leaves a gap in the numbers: renumber, and print the true count
    const fixed = pages.map((p, i) => {
      const strip = [...p.doc.furniture!.strip];
      if (i === 0) strip[2] = pageCountText(pages.length);
      return { ...p, doc: { ...p.doc, page: { ...p.doc.page, no: i + 1 }, furniture: { ...p.doc.furniture!, strip } } };
    });
    const low = fixed.reduce((n, p) => n + Math.max(0, 0.86 - p.fit.fill), 0);
    const poor = fixed.reduce((n, p) => n + Math.max(0, (p.fit.hole_pct ?? 0) - 3) * 8 + Math.max(0, p.template.body.start_px - p.fit.body_px) * 24 + Math.max(0, 11 - p.fit.body_px) * 40, 0);
    cost = unplaced.length * 400 + low * 3000 + poor + cost / Math.max(1, fixed.length) + fixed.length * 10 + (fixed.length ? 0 : 1e6);
    const good = !unplaced.length && fixed.length > 0 && fixed.every((p) => p.fit.fill >= 0.93 && !p.fit.overflow && p.fit.body_px >= p.template.body.start_px - 0.5 && (p.fit.hole_pct ?? 0) <= 5);
    return { pages: fixed, unplaced, reasons, cost, good };
  }

  let best: Plan | null = null;
  // fewer pages first: the first count at which every page comes out full, at (nearly) the template's text size, wins
  const counts = [guess - 1, guess, guess + 1].filter((p) => p >= 1 && p <= max);
  // each way of sharing the short stories out is planned for a page count, and the best of them kept
  const modes: Mode[] = longs.length && shorts.length ? ["front", "even", "light"] : ["front"];
  for (const P of counts) {
    for (const [i, mode] of modes.entries()) {
      const plan = await planAll(P, mode);
      plan.cost += i; // the front page with the briefs column is preferred when it is as good
      if (!plan.pages.length) break;
      if (!best || (plan.good && !best.good) || (plan.good === best.good && plan.cost < best.cost)) best = plan;
      if (best.good) break;
      // far too much copy for this many pages: another way of sharing the short stories out will not mend that
      if (plan.unplaced.length || plan.pages.some((p) => p.fit.body_px < p.template.body.start_px - 1.5)) break;
    }
    if (best?.good) break;
  }
  return { pages: best!.pages, unplaced: best!.unplaced, unplaced_reasons: best!.reasons, evaluations, elapsed_ms: Date.now() - t0 };
}
