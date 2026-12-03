import type { StoryMeasure } from "./dom.js";

/** The owner's rules for stories under 60 words. */
export const MIN_WORDS_PER_LINE = 5;
export const MAX_GAP_EM = 1;

export interface ShortCheck { problems: string[]; shortLines: number; fewestWords: number | null; widestGapEm: number; stories: number }
/**
 * Checks every body line of every short story. Exempt from the five-word rule, and only from that rule: the LAST line of a
 * paragraph (it holds whatever is left over) and the feed's source line (a small credit line of its own, not story text).
 * Headlines, kickers, bylines and photo captions are not story lines and are not counted. The gap rule has no exemption for
 * justified lines; a ragged line's spaces are the font's own, and are measured all the same.
 */
export function checkShortStories(stories: readonly StoryMeasure[]): ShortCheck {
  const problems: string[] = [];
  let fewest: number | null = null, gap = 0, n = 0, count = 0;
  for (const s of stories.filter((x) => x.short)) {
    count++;
    if (s.usedCols > s.cols || s.cols > 2) problems.push(`${s.item}: ${s.usedCols} columns used, ${s.cols} set`);
    for (const l of s.lines) {
      gap = Math.max(gap, l.maxGapEm);
      if (l.maxGapEm > MAX_GAP_EM) problems.push(`${l.item} p${l.p} line ${l.n}: a ${l.maxGapEm.toFixed(2)} em gap: "${l.text}"`);
      if (l.last || l.source) continue;
      n++;
      fewest = fewest == null ? l.words : Math.min(fewest, l.words);
      if (l.words < MIN_WORDS_PER_LINE) problems.push(`${l.item} p${l.p} line ${l.n}: ${l.words} words: "${l.text}"`);
    }
  }
  return { problems, shortLines: n, fewestWords: fewest, widestGapEm: Math.round(gap * 100) / 100, stories: count };
}
