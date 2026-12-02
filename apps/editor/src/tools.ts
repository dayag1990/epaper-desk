import type { BlockStyle, PageDoc, PageItem } from "@epaper/core";
import { continueStory, syncJumps } from "@epaper/core/jumps";
import { defaultRatio, defaultSpan, packedSpans, type Template } from "./layout";
import { clampCols, clampSpan, moveInOrder, rowStep, slotsOf } from "./flow";

export type Docs = Record<string, PageDoc>;

/** Everything a tool needs to know that is not in the docs themselves. */
export interface ToolCtx {
  /** Page ids in page order. */
  order: string[];
  templateOf(pageId: string): Template;
  /** True when this asset id has a picture we can show (so "Remove" can tell a filled slot from an empty one). */
  hasSrc(assetId: string): boolean;
}
export type ToolAction = "span-" | "span+" | "cols-" | "cols+" | "hs-" | "hs+" | "ar-" | "ar+" | "mv-" | "mv+" | "row-" | "row+" | "imgx" | "del";
export interface ToolResult {
  docs: Docs;
  /** Page the item is on afterwards (changes on a move across pages). */
  pageId: string;
  note?: string;
  /** Pages whose docs changed. */
  touched: string[];
}
export const EMPTY_ASSET = "ast_empty-slot";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r2 = (v: number) => +v.toFixed(2);

function withItem(docs: Docs, pageId: string, itemId: string, fn: (it: PageItem) => PageItem): Docs {
  const d = docs[pageId];
  if (!d) return docs;
  return { ...docs, [pageId]: { ...d, items: d.items.map((i) => (i.id === itemId ? fn(i) : i)) } };
}
const find = (docs: Docs, pageId: string, itemId: string) => docs[pageId]?.items.find((i) => i.id === itemId);

/**
 * The prototype's #tool click handler, ported 1:1.
 * Spans are read AFTER row packing (the prototype read them from the DOM), then stored on the item.
 */
export function applyTool(docs: Docs, pageId: string, itemId: string, a: ToolAction, ctx: ToolCtx): ToolResult | null {
  const doc = docs[pageId];
  const item = find(docs, pageId, itemId);
  if (!doc || !item) return null;
  const t = ctx.templateOf(pageId);
  const idx = doc.items.findIndex((i) => i.id === itemId);
  const spanNow = packedSpans(doc, t)[idx]!;
  const colsNow = item.cols ?? (item.kind === "ad" ? 1 : spanNow);
  const done = (d: Docs, extra: Partial<ToolResult> = {}): ToolResult => ({ docs: d, pageId, touched: [pageId], ...extra });

  if (a === "span-" || a === "span+") {
    const v = clamp(spanNow + (a === "span+" ? 1 : -1), 1, 8);
    return done(withItem(docs, pageId, itemId, (i) => withSpan(i, spanNow, v)));
  }
  if (a === "cols-" || a === "cols+") {
    const v = clampCols(colsNow + (a === "cols+" ? 1 : -1), spanNow);
    return done(withItem(docs, pageId, itemId, (i) => ({ ...i, span: spanNow, cols: v })));
  }
  if (a === "hs-" || a === "hs+") {
    const v = clamp(r2((item.hs ?? 1) + (a === "hs+" ? 0.1 : -0.1)), 0.5, 2);
    return done(withItem(docs, pageId, itemId, (i) => ({ ...i, hs: v })));
  }
  if (a === "ar-" || a === "ar+") {
    if (!item.image) return null;
    const cur = item.image.ratio ?? defaultRatio(item.kind, spanNow);
    const v = clamp(r2(cur * (a === "ar+" ? 1.2 : 1 / 1.2)), 0.6, 12);
    return done(withItem(docs, pageId, itemId, (i) => ({ ...i, image: { ...i.image!, ratio: v } })));
  }
  if (a === "mv-" || a === "mv+") {
    const fwd = a === "mv+";
    const j = idx + (fwd ? 1 : -1);
    if (j >= 0 && j < doc.items.length) {
      const items = [...doc.items];
      [items[idx], items[j]] = [items[j]!, items[idx]!];
      return done({ ...docs, [pageId]: { ...doc, items } });
    }
    const pi = ctx.order.indexOf(pageId);
    const target = ctx.order[pi + (fwd ? 1 : -1)];
    if (!target || !docs[target]) return null;
    const moved: PageItem = { ...item, span: spanNow, cols: colsNow };
    const src = { ...doc, items: doc.items.filter((i) => i.id !== itemId) };
    const dst = docs[target]!;
    const dstItems = fwd ? [moved, ...dst.items] : [...dst.items, moved];
    return {
      docs: { ...docs, [pageId]: src, [target]: { ...dst, items: dstItems } },
      pageId: target,
      touched: [pageId, target],
      note: `Moved to page ${docs[target]!.page.no}`,
    };
  }
  if (a === "row-" || a === "row+") {
    const to = rowStep(doc.items.map((i) => i.span ?? defaultSpan(i, t.columns)), idx, a === "row+" ? 1 : -1, t.columns);
    return to == null ? null : done(moveTo(docs, pageId, itemId, to));
  }
  if (a === "imgx") {
    if (!item.image) return null;
    const filled = ctx.hasSrc(item.image.asset_id);
    if (item.kind === "ad" || filled) {
      // fillFig(): empty the slot but keep it
      return done(withItem(docs, pageId, itemId, (i) => ({ ...i, image: { ...i.image!, asset_id: EMPTY_ASSET as never, cutout: false } })));
    }
    return done(withItem(docs, pageId, itemId, (i) => {
      const { image: _drop, ...rest } = i;
      return rest;
    }));
  }
  if (a === "del") {
    return done({ ...docs, [pageId]: { ...doc, items: doc.items.filter((i) => i.id !== itemId) } });
  }
  return null;
}

/** Move an item inside its page so it ends up at index `to` (span and cols unchanged; the packer reflows). */
export function moveTo(docs: Docs, pageId: string, itemId: string, to: number): Docs {
  const d = docs[pageId];
  const from = d?.items.findIndex((i) => i.id === itemId) ?? -1;
  if (!d || from < 0 || from === to) return docs;
  return { ...docs, [pageId]: { ...d, items: moveInOrder(d.items, from, to) } };
}

/** The same width rule as the span+/- buttons: text columns follow when they matched the width, and never exceed it. */
function withSpan(i: PageItem, spanNow: number, v: number): PageItem {
  const colsNow = i.cols ?? (i.kind === "ad" ? 1 : spanNow);
  let cols = colsNow;
  if (i.kind !== "ad" && colsNow === spanNow) cols = v;
  if (cols > v) cols = v;
  return { ...i, span: v, cols };
}

/**
 * Edge handles. "e" / "w" set the width to `value` whole columns; "s" sets the text columns.
 * Dragging the LEFT edge keeps the right edge where it is when the block has row-mates before it:
 * they give up (or take back) the columns. When they cannot, only the width changes.
 */
export function resizeItem(docs: Docs, pageId: string, itemId: string, edge: "e" | "w" | "s", value: number, ctx: ToolCtx): ToolResult | null {
  const doc = docs[pageId];
  const idx = doc?.items.findIndex((i) => i.id === itemId) ?? -1;
  if (!doc || idx < 0) return null;
  const t = ctx.templateOf(pageId);
  const packed = packedSpans(doc, t);
  const spanNow = packed[idx]!;
  const item = doc.items[idx]!;
  const done = (d: Docs): ToolResult => ({ docs: d, pageId, touched: [pageId] });
  if (edge === "s") {
    const v = clampCols(value, spanNow);
    if (v === (item.cols ?? (item.kind === "ad" ? 1 : spanNow))) return null;
    return done(withItem(docs, pageId, itemId, (i) => ({ ...i, span: spanNow, cols: v })));
  }
  const v = clampSpan(value, t.columns);
  if (v === spanNow) return null;
  let items = doc.items.map((i) => (i.id === itemId ? withSpan(i, spanNow, v) : i));
  if (edge === "w") {
    const slots = slotsOf(doc.items.map((i) => i.span ?? defaultSpan(i, t.columns)), t.columns);
    const mates: number[] = [];
    for (let j = idx - 1; j >= 0 && slots[j]!.row === slots[idx]!.row; j--) mates.push(j);
    const delta = v - spanNow;
    if (delta < 0 && mates.length) {
      const j = mates[0]!;
      items = items.map((i, n) => (n === j ? withSpan(i, packed[j]!, packed[j]! - delta) : i));
    } else if (delta > 0 && mates.reduce((a, j) => a + packed[j]! - 1, 0) >= delta) {
      let need = delta;
      for (const j of mates) {
        const take = Math.min(need, packed[j]! - 1);
        if (take > 0) items = items.map((i, n) => (n === j ? withSpan(i, packed[j]!, packed[j]! - take) : i));
        need -= take;
        if (!need) break;
      }
    }
  }
  return done({ ...docs, [pageId]: { ...doc, items } });
}

/** Add / swap a photo (prototype `img`): creates the slot when the story has none. */
export function setPhoto(docs: Docs, pageId: string, itemId: string, assetId: string): Docs {
  return withItem(docs, pageId, itemId, (i) => ({
    ...i,
    image: { asset_id: assetId as never, ratio: i.image?.ratio ?? 1.78, cutout: false, focal: i.image?.focal ?? [0.5, 0.4] },
  }));
}
/** Add an empty photo slot so the sub can tap it and pick a file. */
export function ensureSlot(docs: Docs, pageId: string, itemId: string): Docs {
  const it = find(docs, pageId, itemId);
  if (!it || it.image) return docs;
  return withItem(docs, pageId, itemId, (i) => ({ ...i, image: { asset_id: EMPTY_ASSET as never, ratio: 1.78, cutout: false, focal: [0.5, 0.4] } }));
}
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export function setFocal(docs: Docs, pageId: string, itemId: string, x: number, y: number): Docs {
  return withItem(docs, pageId, itemId, (i) => (i.image ? { ...i, image: { ...i.image, focal: [r2(clamp01(x)), r2(clamp01(y))] } } : i));
}
/** Crop = the shape of the frame (width / height). The focal point decides which part stays in. */
export function setRatio(docs: Docs, pageId: string, itemId: string, ratio: number): Docs {
  return withItem(docs, pageId, itemId, (i) => (i.image ? { ...i, image: { ...i.image, ratio: clamp(r2(ratio), 0.6, 12) } } : i));
}
export function setCutout(docs: Docs, pageId: string, itemId: string, assetId: string): Docs {
  return withItem(docs, pageId, itemId, (i) => (i.image ? { ...i, image: { ...i.image, asset_id: assetId as never, cutout: true } } : i));
}

/** Text typed in the page, read back from the DOM (see PageView.readText). */
export interface TextSnapshot {
  items: { id: string; kicker?: string; head?: string; sub?: string; byline?: string; body?: string[] }[];
  furniture?: { masthead?: string; tagline?: string; strip?: string[]; ears?: string[]; teasers?: string[] };
}
export function applyText(doc: PageDoc, s: TextSnapshot): PageDoc {
  let changed = false;
  const items = doc.items.map((it) => {
    const sn = s.items.find((x) => x.id === it.id);
    if (!sn || !it.text) return it;
    const tx = it.text;
    const next = { ...tx };
    if (sn.kicker !== undefined && sn.kicker !== (tx.kicker ?? "")) next.kicker = sn.kicker;
    if (sn.head !== undefined && sn.head !== tx.head) next.head = sn.head;
    if (sn.sub !== undefined && sn.sub !== (tx.sub ?? "")) next.sub = sn.sub === "" && tx.sub == null ? tx.sub : sn.sub;
    if (sn.byline !== undefined && sn.byline !== (tx.byline ?? "")) next.byline = sn.byline;
    if (sn.body !== undefined && JSON.stringify(sn.body) !== JSON.stringify(tx.body)) next.body = sn.body;
    if (JSON.stringify(next) === JSON.stringify(tx)) return it;
    changed = true;
    return { ...it, text: next };
  });
  let furniture = doc.furniture;
  if (s.furniture && furniture) {
    const f = s.furniture;
    const nf = { ...furniture };
    if (f.masthead !== undefined) nf.masthead = f.masthead;
    if (f.tagline !== undefined) nf.tagline = f.tagline;
    if (f.strip) nf.strip = [0, 1, 2].map((i) => f.strip![i] ?? furniture!.strip[i] ?? "");
    if (f.ears) nf.ears = f.ears;
    if (f.teasers) nf.teasers = f.teasers;
    if (JSON.stringify(nf) !== JSON.stringify(furniture)) {
      furniture = nf;
      changed = true;
    }
  }
  return changed ? { ...doc, items, furniture } : doc;
}

let seq = 0;
export const newItemId = (): `it_${string}` => `it_${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Add story (prototype #addStory): a 4-wide story straight after the selected one, or at the end. */
export function addStory(docs: Docs, pageId: string, afterId: string | null, id: string = newItemId()): Docs {
  const d = docs[pageId];
  if (!d) return docs;
  const n = d.items.length + 1;
  const item: PageItem = { id: id as never, kind: "story", slot: `story_col_span-4-${n}`, span: 4, cols: 4, hs: 1, text: { kicker: null, head: "", sub: null, body: [] } };
  const at = afterId ? d.items.findIndex((i) => i.id === afterId) : -1;
  const items = at >= 0 ? [...d.items.slice(0, at + 1), item, ...d.items.slice(at + 1)] : [...d.items, item];
  return { ...docs, [pageId]: { ...d, items } };
}
/** Place a story from the tray: a new item built from an article's print copy. */
export function placeArticle(
  docs: Docs,
  pageId: string,
  a: { id: string; rev: number; kicker?: string | null; headline: string; subhead?: string | null; byline?: string | null; dateline?: string | null; paras: string[]; image?: { asset_id: string } },
  id: string = newItemId(),
): Docs {
  const d = docs[pageId];
  if (!d) return docs;
  const item: PageItem = {
    id: id as never,
    kind: "story",
    article_id: a.id as never,
    article_rev: a.rev,
    slot: "story_col_span-4-" + (d.items.length + 1),
    span: 4,
    cols: 4,
    hs: 1,
    text: { kicker: a.kicker ?? null, head: a.headline, sub: a.subhead ?? null, body: a.paras, ...(a.byline ? { byline: a.byline } : {}), ...(a.dateline ? { dateline: a.dateline } : {}) },
    ...(a.image ? { image: { asset_id: a.image.asset_id as never, ratio: 2.3, cutout: false, focal: [0.5, 0.4] as [number, number] } } : {}),
  };
  return { ...docs, [pageId]: { ...d, items: [...d.items, item] } };
}

export const PAGE_SIZES = [
  { id: "broadsheet", label: "Broadsheet 381×578", w: 381, h: 578 },
  { id: "berliner", label: "Berliner 315×470", w: 315, h: 470 },
  { id: "tabloid", label: "Tabloid 280×430", w: 280, h: 430 },
  { id: "a3", label: "A3 297×420", w: 297, h: 420 },
] as const;
export function setPageSize(docs: Docs, pageId: string, sizeId: string): Docs {
  const s = PAGE_SIZES.find((x) => x.id === sizeId);
  const d = docs[pageId];
  if (!s || !d) return docs;
  return { ...docs, [pageId]: { ...d, page: { ...d.page, size: s.id, w_mm: s.w, h_mm: s.h } } };
}
export function setStatus(docs: Docs, pageId: string, status: string): Docs {
  const d = docs[pageId];
  return d ? { ...docs, [pageId]: { ...d, status } } : docs;
}

// ---------------------------------------------------------------- newspaper finish: the block "Style" control

export const BLOCK_LABELS: Record<BlockStyle, string> = { plain: "Plain", brief: "Boxed brief", quote: "Pull quote", panel: "Tinted panel" };
export interface StylePatch { block?: BlockStyle; dropcap?: boolean }

/**
 * Switch a block between plain / boxed brief / pull quote / tinted panel and turn its drop cap on or off. A plain block and a
 * switched-off drop cap carry no field at all, so a page that never used the finish stays byte-identical. A pull quote needs room,
 * so it is widened to at least 3 columns (the row packer reflows the rest).
 */
export function setBlockStyle(docs: Docs, pageId: string, itemId: string, patch: StylePatch): Docs {
  return withItem(docs, pageId, itemId, (i) => {
    if (i.kind === "ad") return i;
    let next: PageItem = { ...i };
    if (patch.block !== undefined) {
      if (patch.block === "plain") { const { block: _b, ...rest } = next; next = rest as PageItem; }
      else next.block = patch.block;
      if (patch.block === "quote" && (next.span ?? 3) < 3) { next.span = 3; next.cols = Math.min(next.cols ?? 3, 3); }
    }
    if (patch.dropcap !== undefined) {
      if (patch.dropcap) next.dropcap = true;
      else { const { dropcap: _d, ...rest } = next; next = rest as PageItem; }
    }
    return next;
  });
}

export interface StoryParts { kicker?: string; sub?: string; byline?: string; dateline?: string; caption?: string; credit?: string }
/** The parts of a story typed into fields (label, deck, byline, dateline, photo caption and credit). An empty optional part is not printed. */
export function setStoryParts(docs: Docs, pageId: string, itemId: string, p: StoryParts): Docs {
  return withItem(docs, pageId, itemId, (i) => {
    let next: PageItem = i;
    if (i.text) {
      const tx = { ...i.text };
      for (const k of ["kicker", "sub", "byline", "dateline"] as const) if (p[k] !== undefined) tx[k] = p[k] === "" ? null : p[k]!;
      next = { ...next, text: tx };
    }
    if (next.image && (p.caption !== undefined || p.credit !== undefined)) next = { ...next, image: { ...next.image, ...(p.caption !== undefined ? { caption: p.caption } : {}), ...(p.credit !== undefined ? { credit: p.credit } : {}) } };
    return next;
  });
}

/** Run a story on to another page: the second half moves there and both halves get their "Continued" lines. Null when it cannot be done. */
export function runOnTo(docs: Docs, order: readonly string[], itemId: string, toPageId: string, newId: string = newItemId()): { docs: Docs; touched: string[] } | null {
  const ids = order.filter((id) => docs[id]);
  const list = ids.map((id) => docs[id]!);
  const to = docs[toPageId];
  if (!to) return null;
  const out = continueStory(list, { item: itemId, toPage: to.page.no, newId: newId as never });
  if (!out) return null;
  const next = { ...docs };
  const touched: string[] = [];
  out.forEach((d, i) => { if (d !== list[i]) { next[ids[i]!] = d; touched.push(ids[i]!); } });
  return { docs: next, touched };
}

/**
 * Keep the "Continued on page N" numbers right after any edit that can move a story between pages or change a page number.
 * Returns the docs and the ids of pages whose doc changed (so they are saved too).
 */
export function syncDocs(docs: Docs, order: readonly string[]): { docs: Docs; changed: string[] } {
  const list = order.map((id) => docs[id]).filter((d): d is PageDoc => !!d);
  const ids = order.filter((id) => docs[id]);
  if (!list.some((d) => d.items.some((i) => i.jump))) return { docs, changed: [] };
  const out = syncJumps(list);
  const changed: string[] = [];
  const next = { ...docs };
  out.forEach((d, k) => { if (d !== list[k]) { next[ids[k]!] = d; changed.push(ids[k]!); } });
  return changed.length ? { docs: next, changed } : { docs, changed };
}
