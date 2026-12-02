import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFrozenConf, type FrozenConf } from "@epaper/core";
import { prisma } from "./db.js";

// The api refuses every change to a frozen edition (apps/api/src/lib/frozen.ts). The worker refuses too, so a job left
// in a queue (or retried from the ops desk) cannot touch it either.
const confPath = () => process.env.FROZEN_CONF ?? fileURLToPath(new URL("../../../ops/frozen-edition.conf", import.meta.url));
let cached: { path: string; conf: FrozenConf } | null = null;
export function frozenConf(): FrozenConf {
  const path = confPath();
  if (cached?.path !== path) {
    let conf: FrozenConf = { paper: null, edition: null, epaper: null };
    try { conf = parseFrozenConf(readFileSync(path, "utf8")); } catch { console.warn("frozen edition settings file not found; only rows marked frozen are protected"); }
    cached = { path, conf };
  }
  return cached.conf;
}
export const editionFrozen = (e: { id: string; frozen_at?: Date | null }) => !!e.frozen_at || e.id === frozenConf().edition;
export async function epaperFrozen(e: { id: string; edition_id?: string | null; frozen_at?: Date | null }): Promise<boolean> {
  if (e.frozen_at || e.id === frozenConf().epaper) return true;
  if (!e.edition_id) return false;
  if (e.edition_id === frozenConf().edition) return true;
  return !!(await prisma.edition.findUnique({ where: { id: e.edition_id } }))?.frozen_at;
}
