// Which imported stories go into a new draft edition, and on how many pages. Rules only, no database.

export interface Candidate { id: string; headline: string; words: number; images: number; priority: number; published_at: string; brief?: boolean }

/** One broadsheet page holds about this many "word equivalents" (copy, plus room for headline and photo). Measured on the demo paper. */
export const PAGE_UNITS = 1250;
const MAX_PER_PAGE = 11;
export const MAX_PAGES = 4;
const BRIEF_SHARE = 0.25;
export const units = (c: Pick<Candidate, "words" | "images">) => c.words + 55 + (c.images ? 90 : 0);

export function chooseStories(all: readonly Candidate[], wanted?: number): { pages: number; chosen: Candidate[]; left: { id: string; headline: string; reason: string }[] } {
  const sorted = [...all].sort((a, b) => b.priority - a.priority || b.published_at.localeCompare(a.published_at) || a.id.localeCompare(b.id));
  const left: { id: string; headline: string; reason: string }[] = [];
  const tooLong = (c: Candidate) => units(c) > PAGE_UNITS * 1.35;
  const fits = sorted.filter((c) => !tooLong(c));
  for (const c of sorted.filter(tooLong)) left.push({ id: c.id, headline: c.headline, reason: "too long for a page" });
  const total = fits.reduce((n, c) => n + units(c), 0);
  const pages = Math.max(1, Math.min(wanted ?? MAX_PAGES, wanted ?? Math.max(1, Math.round(total / PAGE_UNITS))));
  const room = pages * PAGE_UNITS;
  const chosen: Candidate[] = [];
  let used = 0;
  const take = (list: readonly Candidate[], upTo: number) => {
    for (const c of list)
      if (!chosen.includes(c) && chosen.length < pages * MAX_PER_PAGE && used + units(c) <= upTo) { chosen.push(c); used += units(c); }
  };
  // long stories lead, but a part of the room is kept for summaries, so a summaries-only feed still shows as a column of briefs
  const briefs = fits.filter((c) => c.brief);
  const kept = Math.min(room * BRIEF_SHARE, briefs.reduce((n, c) => n + units(c), 0));
  take(fits.filter((c) => !c.brief), room - kept);
  take(briefs, room);
  take(fits, room);
  for (const c of fits) if (!chosen.includes(c)) left.push({ id: c.id, headline: c.headline, reason: "no room left" });
  // everything was longer than a page: plan the first one anyway, the planner says what it cannot fit
  if (!chosen.length && sorted.length) { chosen.push(sorted[0]!); left.splice(left.findIndex((x) => x.id === sorted[0]!.id), 1); }
  return { pages, chosen, left };
}

const SETS: Record<string, string> = { Latn: "broadsheet-en", Guru: "broadsheet-pa", Taml: "broadsheet-ta" };
const SCRIPT_NAMES: Record<string, string> = { Latn: "English", Guru: "Punjabi", Taml: "Tamil", Deva: "Hindi", Arab: "Urdu", Beng: "Bengali", Telu: "Telugu", Knda: "Kannada", Mlym: "Malayalam" };
export const scriptName = (s: string) => SCRIPT_NAMES[s] ?? s;
export const templateFor = (script: string): string | null => SETS[script] ?? null;
