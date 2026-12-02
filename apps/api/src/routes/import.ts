import { z } from "zod";
import {
  createRssConnector, cxmlConnector, decodeText, FetchError, GuardedFetcher, importedAdapter, LIMITS, MemoryArticleStore,
  parseFeed, plainError, safeUrl, syncSource, wordCount, type Fetcher, type SafeDeps,
} from "@epaper/connectors";
import type { Article } from "@epaper/core";
import { prisma } from "../db.js";
import { audit, requireRole } from "../auth.js";
import { ApiError, notFound } from "../errors.js";
import type { FileDriver } from "../files/index.js";
import { enqueue } from "../lib/enqueue.js";
import { storeFile } from "../lib/store.js";
import { paperRef, sourceRef } from "../lib/domain.js";
import { plainSourceStatus } from "../lib/admin.js";
import { publicPapers } from "../lib/publicedge.js";
import { allow } from "../lib/ratelimit.js";
import { chooseStories, scriptName, templateFor } from "../lib/importplan.js";
import type { App } from "./types.js";

// Importing on the public address: an editor adds a feed or uploads a ContentXML file for THEIR OWN paper, fetches it,
// and makes a NEW draft edition from it. Nothing else about sources can be changed from outside (lib/publicedge.ts).
// Every route: owner or editor only, and every query carries the paper of the session, never one from the request.

const Id = z.object({ id: z.string().uuid() });
const EDITORS = ["owner", "editor"] as const;
const HOUR = 3600_000;
const day = (d: Date) => d.toISOString().slice(0, 10);
const hhmm = (d: Date) => d.toISOString().slice(11, 16);

const Credit = z.string().trim().max(120).optional();
const Name = z.string().trim().max(120).optional();

export interface ImportDeps { guard?: SafeDeps & { timeoutMs?: number } }

/** One at a time per paper, so two quick presses cannot both slip under a limit. */
const queues = new Map<string, Promise<unknown>>();
function oneByOne<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(key) ?? Promise.resolve()).then(fn, fn);
  queues.set(key, next.catch(() => undefined));
  return next;
}

/** Fetches counted in the last hour. The record is the audit log, so a restart forgets nothing; scripts/reset-demo.sh starts the count again. */
export async function syncUse(paper_id: string, now = Date.now()) {
  const reset = await prisma.auditLog.findMany({ where: { paper_id, action: "import_reset" }, orderBy: { at: "desc" }, take: 1 });
  const since = new Date(Math.max(now - HOUR, reset[0]?.at ? new Date(reset[0].at).getTime() : 0));
  const rows = await prisma.auditLog.findMany({ where: { paper_id, action: "import_sync", at: { gt: since } }, orderBy: { at: "asc" } });
  const used = rows.length;
  return { used, next_at: used >= LIMITS.syncsPerHour ? new Date(new Date(rows[used - LIMITS.syncsPerHour]!.at).getTime() + HOUR) : null };
}

const countSources = (paper_id: string) => prisma.source.count({ where: { paper_id, deleted_at: null } });
async function assertRoom(paper_id: string) {
  if ((await countSources(paper_id)) >= LIMITS.sourcesPerPaper)
    throw new ApiError(409, "too_many_sources", `This paper already has ${LIMITS.sourcesPerPaper} sources, which is the limit. Remove one first.`);
}

async function ownImportSource(id: string, paper_id: string) {
  const s = await prisma.source.findFirst({ where: { id, paper_id, origin: "import", deleted_at: null } });
  if (!s) throw notFound("That imported source");
  return s;
}

/** A dry run of the whole import into memory: what would arrive, or why nothing would. */
async function preview(kind: "rss" | "cxml", config: Record<string, unknown>, fetcher?: Fetcher) {
  const inner = kind === "rss" ? createRssConnector(fetcher!) : cxmlConnector;
  const store = new MemoryArticleStore();
  const rep = await syncSource(importedAdapter(inner as never, { kind }), config, undefined, { paperId: "pap_preview", sourceId: "src_preview" }, store, { limit: LIMITS.storiesPerSync });
  const all = store.all();
  if (!all.length) throw new ApiError(422, "no_stories", rep.rejected.length ? `No story could be read. The first problem: ${rep.rejected[0]!.reasons[0]}` : "There are no stories in it.");
  return { found: all.length, summaries_only: all.filter((a) => a.summary_only).length, rejected: rep.rejected.length, first_problem: rep.rejected[0]?.reasons[0] ?? null };
}

const FEED_CODES: Record<string, number> = { bad_url: 400, blocked_address: 400, too_big: 413 };

export function importRoutes(app: App, driver: FileDriver, deps: ImportDeps = {}) {
  app.get("/v1/import", { schema: { tags: ["import"] }, preHandler: requireRole(...EDITORS) }, async (req) => {
    const paper_id = req.principal!.paper_id;
    const rows = await prisma.source.findMany({ where: { paper_id, origin: "import", deleted_at: null }, orderBy: { created_at: "asc" } });
    const use = await syncUse(paper_id);
    const sources = [];
    for (const s of rows) {
      const arts = await prisma.article.findMany({ where: { paper_id, source_id: s.id, deleted_at: null } });
      const cfg = s.config as { url?: string; filename?: string; credit?: string | null };
      sources.push({
        id: s.id, name: s.name, kind: s.kind, url: cfg.url ?? null, filename: cfg.filename ?? null, credit: cfg.credit ?? null,
        health: plainSourceStatus(s.status, s.last_sync_at), last_sync_at: s.last_sync_at,
        stories: arts.length, summaries_only: arts.filter((a) => (a.data as { summary_only?: boolean })?.summary_only).length,
        lang: arts[0]?.lang ?? null,
      });
    }
    const mb = (n: number) => n / 1024 / 1024;
    return {
      public_address: !!publicPapers(req),
      limits: { sources: LIMITS.sourcesPerPaper, syncs_per_hour: LIMITS.syncsPerHour, stories_per_sync: LIMITS.storiesPerSync, feed_mb: mb(LIMITS.feedBytes), xml_mb: mb(LIMITS.xmlBytes) },
      used: { sources: await countSources(paper_id), syncs: use.used, next_sync_at: use.next_at },
      sources,
    };
  });

  app.post("/v1/import/feeds", {
    schema: { tags: ["import"], body: z.object({ url: z.string().trim().min(1).max(2000), name: Name, credit: Credit }) },
    preHandler: requireRole(...EDITORS),
  }, async (req, reply) => {
    const p = req.principal!;
    return oneByOne(p.paper_id, async () => {
      await assertRoom(p.paper_id);
      if (!allow(`feedcheck:${p.paper_id}`, 30, HOUR)) throw new ApiError(429, "too_many_tries", "Too many feed addresses were tried in the last hour. Wait a while and try again.");
      const url = safeUrl(req.body.url);
      if (!url) throw new ApiError(400, "bad_url", "That is not a web address we can read. It must start with http:// or https://.");
      const mine = await prisma.source.findMany({ where: { paper_id: p.paper_id, origin: "import", deleted_at: null } });
      if (mine.some((s) => (s.config as { url?: string }).url === url)) throw new ApiError(409, "already_added", "This feed is already in your list. Press \"Sync\" on it to fetch new stories.");
      let seen;
      try {
        const res = await new GuardedFetcher({ ...deps.guard, maxBytes: LIMITS.feedBytes }).get(url, { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" });
        if (!parseFeed(res.text, res.url).length) throw new ApiError(422, "empty_feed", "That feed has no stories in it right now.");
        seen = { res, report: await preview("rss", { url, limit: LIMITS.storiesPerSync }, { get: async () => res }) };
      } catch (e) {
        if (e instanceof ApiError) throw e;
        if (e instanceof FetchError) throw new ApiError(FEED_CODES[e.code] ?? 422, e.code, e.message);
        throw new ApiError(422, "not_a_feed", plainError(e));
      }
      const title = /<title[^>]*>(?:<!\[CDATA\[)?\s*([^<\]]{1,120})/i.exec(seen.res.text)?.[1]?.trim();
      const row = await prisma.source.create({ data: { paper_id: p.paper_id, kind: "rss", origin: "import", name: req.body.name || title || new URL(url).hostname, config: { url, limit: LIMITS.storiesPerSync, ...(req.body.credit ? { credit: req.body.credit } : {}) } } });
      await audit(p.paper_id, p.user_id, "create", "source", row.id, null, { import: "rss", url });
      return reply.status(201).send({ id: row.id, name: row.name, ...seen.report });
    });
  });

  app.post("/v1/import/files", {
    bodyLimit: LIMITS.xmlBytes + 1024 * 1024,
    schema: { tags: ["import"], querystring: z.object({ filename: z.string().max(200).default("upload.xml"), name: Name, credit: Credit }), body: z.any() },
    preHandler: requireRole(...EDITORS),
  }, async (req, reply) => {
    const p = req.principal!;
    const data = req.body as Buffer;
    if (!Buffer.isBuffer(data) || !data.length) throw new ApiError(400, "empty_file", "That file is empty. Choose a ContentXML (.xml or .cxml) file.");
    if (data.length > LIMITS.xmlBytes) throw new ApiError(413, "too_big", "That file is bigger than 10 MB, which is the limit for XML.");
    return oneByOne(p.paper_id, async () => {
      await assertRoom(p.paper_id);
      const xml = decodeText(data).replace(/^﻿/, "");
      let report;
      try {
        report = await preview("cxml", { xml });
      } catch (e) {
        if (e instanceof ApiError) throw e;
        throw new ApiError(422, "bad_xml", plainError(e));
      }
      const filename = req.query.filename.replace(/[^\p{L}\p{M}\p{N}._ ()-]/gu, "_").slice(0, 120) || "upload.xml";
      // stored as UTF-8 text, exactly what was checked
      const f = await storeFile(driver, p.paper_id, "import", "cxml", Buffer.from(xml, "utf8"), p.user_id);
      const row = await prisma.source.create({ data: { paper_id: p.paper_id, kind: "cxml", origin: "import", name: req.query.name || filename, config: { file: f.key, filename, bytes: data.length, ...(req.query.credit ? { credit: req.query.credit } : {}) } } });
      await audit(p.paper_id, p.user_id, "upload", "source", row.id, null, { import: "cxml", filename });
      return reply.status(201).send({ id: row.id, name: row.name, ...report });
    });
  });

  app.post("/v1/import/sources/:id/sync", { schema: { tags: ["import"], params: Id }, preHandler: requireRole(...EDITORS) }, async (req, reply) => {
    const p = req.principal!;
    const src = await ownImportSource(req.params.id, p.paper_id);
    return oneByOne(p.paper_id, async () => {
      const cur = await ownImportSource(src.id, p.paper_id);
      if (cur.status === "syncing" && cur.updated_at && Date.now() - new Date(cur.updated_at).getTime() < 60_000) throw new ApiError(409, "already_syncing", "This one is being fetched right now. Give it a moment.");
      const use = await syncUse(p.paper_id);
      if (use.next_at) throw new ApiError(429, "too_many_syncs", `This paper has used its ${LIMITS.syncsPerHour} fetches for this hour. You can fetch again after ${hhmm(use.next_at)} UTC.`);
      await audit(p.paper_id, p.user_id, "import_sync", "source", cur.id, null, null);
      await prisma.source.update({ where: { id: cur.id }, data: { status: "syncing", updated_at: new Date() } });
      const j = await enqueue("source.sync", p.paper_id, { source_id: cur.id }, `sync:${cur.id}:${Date.now()}`);
      return reply.status(202).send({ job_id: j.id, syncs_used: use.used + 1, syncs_per_hour: LIMITS.syncsPerHour });
    });
  });

  app.delete("/v1/import/sources/:id", { schema: { tags: ["import"], params: Id }, preHandler: requireRole(...EDITORS) }, async (req) => {
    const p = req.principal!;
    const src = await ownImportSource(req.params.id, p.paper_id);
    await prisma.source.update({ where: { id: src.id }, data: { deleted_at: new Date() } });
    await audit(p.paper_id, p.user_id, "delete", "source", src.id, { name: src.name }, null);
    return { ok: true };
  });

  // "Run edition": always a NEW draft edition, from imported stories only, then the planner runs on it.
  app.post("/v1/import/editions", {
    schema: { tags: ["import"], body: z.object({ source_ids: z.array(z.string().uuid()).min(1).max(LIMITS.sourcesPerPaper), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), pages: z.number().int().min(1).max(8).optional() }) },
    preHandler: requireRole(...EDITORS),
  }, async (req, reply) => {
    const p = req.principal!;
    const sources = [];
    for (const id of new Set(req.body.source_ids)) sources.push(await ownImportSource(id, p.paper_id));
    if (sources.some((s) => s.status === "syncing")) throw new ApiError(409, "still_syncing", "Stories are still being fetched. Wait for that to finish, then run the edition.");
    const rows = await prisma.article.findMany({ where: { paper_id: p.paper_id, source_id: { in: sources.map((s) => s.id) }, deleted_at: null } });
    if (!rows.length) throw new ApiError(409, "no_stories", "There are no stories from these sources yet. Press \"Sync\" first.");
    const arts = rows.map((r) => r.data as unknown as Article);
    const scripts = [...new Set(arts.map((a) => a.script ?? "Latn"))];
    if (scripts.length > 1) throw new ApiError(409, "mixed_languages", `These sources are in different languages (${scripts.map(scriptName).join(" and ")}). Choose sources in one language for one edition.`);
    const template_set = templateFor(scripts[0]!);
    if (!template_set) throw new ApiError(409, "no_template", `There is no page design for ${scriptName(scripts[0]!)} yet.`);
    if (!allow(`importedition:${p.paper_id}`, 20, HOUR)) throw new ApiError(429, "too_many_editions", "Too many editions were made in the last hour. Wait a while.");

    // a ContentXML file already says which story goes on which page; feed stories are chosen to fill a few pages
    const fixed = sources.every((s) => s.kind === "cxml");
    const pick = fixed ? null : chooseStories(arts.map((a) => ({ id: a.id, headline: a.headline, words: wordCount(a), images: a.images.length, priority: a.priority, published_at: a.published_at, brief: !!a.summary_only })), req.body.pages);
    const article_ids = pick ? pick.chosen.map((c) => c.id) : arts.map((a) => a.id);
    const pages = pick?.pages ?? req.body.pages;

    // by default the date is today, or the date readers see now if that is later: publishing then really puts it in front
    const live = await prisma.epEdition.findMany({ where: { paper_id: p.paper_id, status: "published" }, orderBy: [{ date: "desc" }], take: 1 });
    const today = day(new Date());
    const date = req.body.date ?? (live[0] && day(new Date(live[0].date)) > today ? day(new Date(live[0].date)) : today);
    const now = new Date();
    const meta = { source_ids: sources.map((s) => s.id), article_ids, ...(pages ? { pages } : {}), left_out: pick?.left.length ?? 0 };
    const ed = await prisma.edition.create({ data: { paper_id: p.paper_id, date: new Date(date), name: `Import ${now.toISOString().slice(5, 19).replace("T", " ")}.${String(now.getUTCMilliseconds()).padStart(3, "0")}`, template_set, created_by: p.user_id, origin: "import", import_meta: meta, status: "planning" } });
    const j = await enqueue("edition.autoplan", p.paper_id, { edition_id: ed.id, article_ids, ...(pages ? { pages } : {}), requested_by: p.user_id }, `autoplan:${ed.id}:${Date.now()}`);
    await audit(p.paper_id, p.user_id, "create", "edition", ed.id, null, { import: true, date, stories: article_ids.length });
    return reply.status(202).send({ id: ed.id, date, job_id: j.id, stories: article_ids.length, left_out: pick?.left.length ?? 0, pages: pages ?? null });
  });
}
