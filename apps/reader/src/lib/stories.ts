/* The stories of an edition, from its tap zones. A story continued on another page is one story. No DOM. */
import type { Zone } from "./types";

export interface StoryPart { page: number; zone: Zone }
export interface Story { key: string; title: string; url: string | null; page: number; parts: StoryPart[] }

export const storyKey = (z: Zone) => z.article_id ?? z.id;
const top = (z: Zone) => Math.min(...z.rects.map((r) => r[1]));
const left = (z: Zone) => Math.min(...z.rects.map((r) => r[0]));

/** In reading order: page by page, then top to bottom, left to right. */
export function storiesOf(zones: Record<number, { zones: Zone[] } | undefined>): Story[] {
  const out: Story[] = [], seen = new Map<string, Story>();
  for (const no of Object.keys(zones).map(Number).sort((a, b) => a - b)) {
    for (const z of [...(zones[no]?.zones ?? [])].sort((a, b) => top(a) - top(b) || left(a) - left(b))) {
      const key = storyKey(z), had = seen.get(key);
      if (had) { had.parts.push({ page: no, zone: z }); had.url ??= z.url ?? null; continue; }
      const s: Story = { key, title: z.title, url: z.url ?? null, page: no, parts: [{ page: no, zone: z }] };
      seen.set(key, s); out.push(s);
    }
  }
  return out;
}
