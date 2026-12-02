/**
 * Tamil line breaking (templates with body.breaks = "tamil"). Pure string functions, no DOM: the same code builds the markup in
 * the editor, the headless fit and the PDF. Rule and limits: docs/tamil-breaks.md.
 *
 * A BREAK UNIT is a grapheme cluster plus every following consonant+pulli (dead consonant) cluster, so a line never starts with
 * one. ஸ்ரீ / ஶ்ரீ and க்ஷ stay whole; a dead consonant at the start of a word joins the next unit; ஃ stays with the unit before it.
 * A word may break between two units when at least two grapheme clusters stay on each side. Nothing is added to the text itself:
 * the break points are <wbr> elements (no character, no hyphen), so textContent stays the clean source text.
 */
/** Grapheme clusters that must stay on each side of a break (a unit such as காட் or தில் is two clusters). */
export const MIN_SIDE_CLUSTERS = 2;
/** Units that must follow the last break of a paragraph's last word, so a paragraph never ends on a line holding one unit. */
export const LAST_WORD_MIN_UNITS = 2;
/** A token with digits or Latin letters up to this many graphemes is kept whole (nowrap); a longer one may break between its runs. */
export const TOKEN_WHOLE_MAX = 14;
/** A Latin run (a URL) longer than this may break after / . ? & = _ - so it cannot push out of a 37 mm column. */
export const LATIN_MAX = 20;

const SEG = new Intl.Segmenter("ta", { granularity: "grapheme" });
export const graphemes = (s: string): string[] => Array.from(SEG.segment(s), (g) => g.segment);

/** Consonant (with nothing but joiners) + pulli at the end: a dead consonant, alone or as the end of a conjunct such as க்ஷ். */
const DEAD = /^(?:க்[\u200c\u200d]?ஷ|[க-ஹ])[\u200c\u200d]?்[\u200c\u200d]*$/;
export const isDeadCluster = (g: string): boolean => DEAD.test(g);
/** True when a line that starts like this starts with a pulli consonant (or with a bare combining mark). */
export const startsWithPulli = (line: string): boolean => {
  const t = line.replace(/^[^\p{L}\p{M}\p{N}]+/u, "");
  if (!t) return false;
  const g = graphemes(t.slice(0, 12));
  if (/^\p{M}/u.test(t)) return true;
  if ((g[0] === "ஸ்" || g[0] === "ஶ்") && g[1] === "ரீ") return false; // ஸ்ரீ is one letter
  if (g[0] === "க்" && g[1]?.startsWith("ஷ")) return isDeadCluster(g[0] + g[1]);
  return isDeadCluster(g[0]!);
};

/** Grapheme clusters with the conjuncts that must stay whole joined: ஸ்ரீ, ஶ்ரீ, க்ஷ… */
function clusters(word: string): string[] {
  const g = graphemes(word);
  const out: string[] = [];
  for (let i = 0; i < g.length; i++) {
    const a = g[i]!, b = g[i + 1];
    if ((a === "ஸ்" || a === "ஶ்") && b === "ரீ") { out.push(a + b); i++; }
    else if (a === "க்" && b?.startsWith("ஷ")) { out.push(a + b); i++; }
    else out.push(a);
  }
  return out;
}

/** The break units of one run of Tamil letters. Joined, they give the input back exactly. */
export function tamilUnits(word: string): string[] {
  const units: string[] = [];
  let carry = "";
  for (const c of clusters(word)) {
    const sticks = isDeadCluster(c) || c.startsWith("ஃ");
    if (sticks && units.length) units[units.length - 1] += c;
    else if (isDeadCluster(c)) carry += c; // a dead consonant opening the word joins the next unit
    else { units.push(carry + c); carry = ""; }
  }
  if (carry) units.push(carry);
  return units;
}

/**
 * The units grouped so that every boundary between two groups is an allowed break: at least MIN_SIDE_CLUSTERS clusters on each
 * side, and at least `minRightUnits` units after the break (2 for the last word of a paragraph).
 */
export function breakParts(word: string, minRightUnits = 1): string[] {
  const u = tamilUnits(word);
  const size = u.map((x) => graphemes(x).length);
  const total = size.reduce((a, b) => a + b, 0);
  const parts: string[] = [];
  let cur = "", left = 0;
  for (let i = 0; i < u.length; i++) {
    cur += u[i]!;
    left += size[i]!;
    if (u.length - 1 - i >= minRightUnits && left >= MIN_SIDE_CLUSTERS && total - left >= MIN_SIDE_CLUSTERS) { parts.push(cur); cur = ""; }
  }
  if (cur) parts.push(cur);
  return parts.length ? parts : [word];
}

const escHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const nowrap = (s: string) => `<span class="nw">${escHtml(s)}</span>`;
/** Letters, vowel signs, pulli, au length mark, joiners: a run of these is a Tamil word. Tamil digits and signs are not. */
const TAMIL_RUN = /([ஂ-ஹா-்ௐௗ\u200c\u200d]+)/u;
const NEEDS_NOWRAP = /[\p{N}]|(?![஀-௿])\p{L}/u;
const tamilHtml = (run: string, minRight: number) => breakParts(run, minRight).map(escHtml).join("<wbr>");

/** A digit / Latin / punctuation run. */
function otherHtml(run: string): string {
  if (!NEEDS_NOWRAP.test(run)) return escHtml(run);
  if (run.length <= LATIN_MAX) return nowrap(run);
  // a long URL: whole chunks, breaking after a separator
  return (run.match(/[^/.?&=_-]*[/.?&=_-]+|[^/.?&=_-]+/g) ?? [run]).map(nowrap).join("<wbr>");
}

function wordHtml(token: string, last = false): string {
  if (NEEDS_NOWRAP.test(token) && graphemes(token).length <= TOKEN_WHOLE_MAX) return nowrap(token);
  // split() with a capturing group: odd entries are the Tamil runs
  const runs = token.split(TAMIL_RUN);
  const lastRun = runs.length % 2 ? runs.length - 2 : runs.length - 1;
  return runs.map((p, i) => (!p ? "" : i % 2 ? tamilHtml(p, last && i === lastRun ? LAST_WORD_MIN_UNITS : 1) : otherHtml(p))).join("");
}

/** True when the token is one single Tamil unit (with or without punctuation): it must not stand alone on a last line. */
function singleUnit(token: string): boolean {
  if (NEEDS_NOWRAP.test(token)) return false;
  const runs = token.split(TAMIL_RUN).filter((_, i) => i % 2);
  return runs.length === 1 && tamilUnits(runs[0]!).length === 1;
}

/**
 * Text -> HTML with the Tamil break points: <wbr> between break units, one nowrap span per number / date / Latin word / URL, and a
 * nowrap space before a last word of one single unit. The text content of the result is exactly the input.
 */
export function tamilHtmlText(text: string): string {
  const parts = text.split(/(\s+)/);
  let last = parts.length - 1;
  while (last >= 0 && !parts[last]!.trim()) last--;
  const glue = last >= 2 && singleUnit(parts[last]!) ? last - 1 : -1;
  return parts.map((p, i) => (!p ? "" : /^\s+$/.test(p) ? (i === glue ? nowrap(p) : escHtml(p)) : wordHtml(p, i === last))).join("");
}
