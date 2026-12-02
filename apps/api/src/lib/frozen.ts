import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFrozenConf, type FrozenConf } from "@epaper/core";
import { prisma } from "../db.js";
import { ApiError } from "../errors.js";

// A frozen edition never changes. Two ways to be frozen, either is enough:
//   1. ops/frozen-edition.conf (copied into the image) names it: nothing to run after a deploy;
//   2. the row has frozen_at set (scripts/freeze-edition.sh), for editions frozen later.
const confPath = () => process.env.FROZEN_CONF ?? fileURLToPath(new URL("../../../../ops/frozen-edition.conf", import.meta.url));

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

export const editionFrozen = (e: { id: string; frozen_at?: Date | null }): boolean => !!e.frozen_at || e.id === frozenConf().edition;

export const frozenError = (code = 409) => new ApiError(code, "frozen", "This edition is frozen. Nothing in it can be changed.", code === 423 ? { locked_by: { id: "-", name: "Frozen edition" } } : undefined);

export function assertOpen(e: { id: string; frozen_at?: Date | null }) {
  if (editionFrozen(e)) throw frozenError();
}
export async function editionIdFrozen(edition_id: string): Promise<boolean> {
  const e = await prisma.edition.findUnique({ where: { id: edition_id } });
  return editionFrozen(e ?? { id: edition_id });
}
export async function assertEditionIdOpen(edition_id: string) {
  if (await editionIdFrozen(edition_id)) throw frozenError();
}
export async function epaperFrozen(e: { id: string; edition_id?: string | null; frozen_at?: Date | null }): Promise<boolean> {
  if (e.frozen_at || e.id === frozenConf().epaper) return true;
  return e.edition_id ? editionIdFrozen(e.edition_id) : false;
}
export async function assertEpaperOpen(e: { id: string; edition_id?: string | null; frozen_at?: Date | null }) {
  if (await epaperFrozen(e)) throw frozenError();
}
/** A story that sits on a page of a frozen edition: changing or hiding it would change that edition. */
export async function assertStoryOpen(paper_id: string, article_id: string) {
  const on = await prisma.pageArticle.findMany({ where: { paper_id, article_id } });
  if (!on.length) return;
  const pages = await prisma.page.findMany({ where: { id: { in: on.map((x) => x.page_id) }, deleted_at: null } });
  for (const id of new Set(pages.map((p) => p.edition_id)))
    if (await editionIdFrozen(id)) throw new ApiError(409, "frozen", "This edition is frozen, and this story is on one of its pages, so the story cannot be changed.");
}
