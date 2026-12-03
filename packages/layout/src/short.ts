/**
 * SHORT STORIES: the small pure rules the renderer, the planner, the editor and the checks share. No DOM, no Node.
 * A "short story" is one with fewer than SHORT_WORDS words of its own (the source line a feed import adds is not counted).
 * Everything here only matters on a page that carries `page.layout`; other pages are rendered as before.
 */
export const SHORT_WORDS = 60;
/** Up to this many words a short story is always ONE text column; above it, it may take two (in a wide enough block). */
export const ONE_COLUMN_WORDS = 40;

/** The credit line an imported story ends with: "Example Wire. Original story at example.com." (see connectors/imported.ts). */
const SOURCE_LINE = /(?:^|[.!?]\s+)Original story at [\p{L}\p{N}.-]+\.?\s*$/u;
export const isSourcePara = (text: string): boolean => SOURCE_LINE.test(text.trim());

/** The words of a story's own text: every paragraph, without the closing source line. */
export function storyWords(paras: readonly string[]): number {
  const own = paras.length > 1 && isSourcePara(paras[paras.length - 1]!) ? paras.slice(0, -1) : paras;
  return own.reduce((n, p) => n + p.split(/\s+/).filter(Boolean).length, 0);
}
export const isShortText = (paras: readonly string[]): boolean => storyWords(paras) < SHORT_WORDS;

/** Text columns a short story gets: one; two only when it is over ONE_COLUMN_WORDS words AND the block is wide enough for two readable ones. */
export function shortColumns(words: number, span: number, wanted: number): number {
  return words > ONE_COLUMN_WORDS && span >= 4 ? Math.min(2, Math.max(1, wanted)) : 1;
}

/** One cell of a short-story page's grid: a single story, or a briefs group (consecutive items with the same `group` key). */
export interface Cell { items: number[]; group: string | null }
export function cellsOf(items: readonly { group?: string }[]): Cell[] {
  const out: Cell[] = [];
  items.forEach((it, i) => {
    const last = out[out.length - 1];
    if (it.group && last && last.group === it.group) last.items.push(i);
    else out.push({ items: [i], group: it.group ?? null });
  });
  return out;
}
/** Lanes (side-by-side columns) of a briefs group: from its members' `lane`, never narrower than two grid columns each. */
export function groupLanes(members: readonly { lane?: number }[], span: number): number[][] {
  const max = Math.max(1, Math.floor(span / 2));
  const by = new Map<number, number[]>();
  members.forEach((m, i) => { const l = Math.min(max - 1, m.lane ?? 0); by.set(l, [...(by.get(l) ?? []), i]); });
  return [...by.keys()].sort((a, b) => a - b).map((k) => by.get(k)!);
}
