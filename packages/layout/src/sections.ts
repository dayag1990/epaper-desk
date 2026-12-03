import type { Article } from "@epaper/core";

/**
 * Section labels from the feed's own categories, in readable form. Categories that say nothing on a printed page (a language
 * name, "feature", "weblog", plain "news") are skipped. A feed that sends no category at all often says it in the address
 * (".../world-news/..."), which is used next. Nothing is made up: with neither, a story has no label.
 */
const LANGUAGES = "english french spanish portuguese german italian russian arabic urdu hindi bengali tamil telugu punjabi chinese japanese korean swahili turkish persian farsi kyrgyz kazakh uzbek indonesian malay nepali dutch polish greek".split(" ");
const GENERIC = ["news", "main", "feature", "features", "weblog", "blog", "quick reads", "general", "uncategorized", "uncategorised", "latest", "latest news", "top stories", "home", "story", "stories", "all", "default", "article", "articles", "featured", "headlines"];
const USELESS = new Set([...LANGUAGES, ...GENERIC]);
const SMALL = new Set(["and", "of", "the", "in", "on", "for", "to"]);
/** Address path parts that are a section even without the "-news" ending. */
const PATH_SECTIONS = new Set(["world", "india", "sport", "sports", "business", "opinion", "city", "cities", "entertainment", "science", "technology", "health", "education", "politics", "culture"]);

export function readableLabel(raw: string): string | null {
  let s = raw.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/\s+news$/i, "").trim();
  if (!s || s.length > 28 || USELESS.has(s.toLowerCase()) || /^\d+$/.test(s)) return null;
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s; // the feed's own capitals
  return s.toLowerCase().split(" ").map((w, i) => (i && SMALL.has(w) ? w : w.replace(/^\p{L}/u, (c) => c.toUpperCase()))).join(" ");
}

function fromAddress(url: string): string | null {
  let parts: string[];
  try { parts = new URL(url).pathname.toLowerCase().split("/").filter(Boolean).slice(0, 3); } catch { return null; }
  const hit = parts.find((p) => /^[a-z]+(?:-[a-z]+)?-news$/.test(p) || PATH_SECTIONS.has(p));
  return hit ? readableLabel(hit) : null;
}

/** Every usable label of a story, best first: its section, the section named in its address, then its tags. */
export function labelsOf(a: Pick<Article, "section" | "tags" | "url">): string[] {
  const tags = a.tags.map(readableLabel);
  const own = readableLabel(a.section);
  // the same category as a tag carries the feed's own capitals
  const section = own ? tags.find((t) => t?.toLowerCase() === own.toLowerCase()) ?? own : null;
  const out: string[] = [];
  for (const l of [section, fromAddress(a.url), ...tags]) if (l && !out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
  return out;
}

/**
 * The label in a page's header band: the lead story's, unless the page before already carries it; then another story's on this
 * page, then another of the lead's own. A page led by a short story among several categories names its two biggest ones.
 */
export function pageLabel(stories: readonly Pick<Article, "section" | "tags" | "url">[], previous: string | null, shortLed: boolean): string {
  const first = stories.map((s) => labelsOf(s)[0]).filter((x): x is string => !!x);
  const count = new Map<string, number>();
  for (const l of first) count.set(l, (count.get(l) ?? 0) + 1);
  const common = [...count.keys()].sort((a, b) => count.get(b)! - count.get(a)!);
  const options = [
    ...(shortLed && common.length > 1 ? [`${common[0]} & ${common[1]}`] : []),
    ...(shortLed ? common : []),
    ...(stories[0] ? labelsOf(stories[0]).slice(0, 1) : []),
    ...first,
    ...(stories[0] ? labelsOf(stories[0]) : []),
  ];
  return options.find((o) => o !== previous) ?? options[0] ?? "News";
}

/** The edition's name for the masthead bar; a name the importer made up for itself ("Import 12-02 23:16:52.557") says nothing to a reader. */
export function editionLabel(name: string | null | undefined): string {
  const t = (name ?? "").replace(/\s+/g, " ").trim();
  return /^import \d\d-\d\d \d\d:\d\d/i.test(t) ? "" : t.toUpperCase();
}
