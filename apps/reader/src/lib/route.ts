/* Every date, page and story has its own address: #/<date|latest>/<page>[/s/<story>] */
export interface Route { date: string; page: number; story: string | null }

export function parseHash(hash: string): Route {
  const m = /^#\/([^/]+)(?:\/(\d+))?(?:\/s\/([^/?]+))?/.exec(hash);
  if (!m) return { date: "latest", page: 1, story: null };
  return { date: m[1]!, page: m[2] ? Math.max(1, +m[2]) : 1, story: m[3] ? safeDecode(m[3]) : null };
}
const safeDecode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export const hashFor = (r: Route) => `#/${r.date}/${r.page}${r.story ? `/s/${encodeURIComponent(r.story)}` : ""}`;
