import { createAniConnector, createHtmlConnector, createRssConnector, createWordpressConnector, cxmlConnector, feedFormat, knownPhotos, NO_BASE_NOTE, parseAni, pushConnector, PoliteFetcher, syncSource, plainError, FetchError, GuardedFetcher, importedAdapter, LIMITS, RejectError, type Adapter, type ArticleStore, type Fetcher, type SyncReport } from "@epaper/connectors";
import type { Article } from "@epaper/core";
import { prisma } from "../db.js";
import { driver, enqueue, paperRef, sourceRef, stripRef, type JobCtx } from "../ctx.js";
import type { Envelope } from "../main.js";
import { editionFrozen } from "../frozen.js";

export function adapterFor(kind: string): Adapter<any> | null {
  const f = new PoliteFetcher();
  switch (kind) {
    case "rss": return createRssConnector(f);
    case "wordpress": return createWordpressConnector(f);
    case "scrape": case "html": return createHtmlConnector(f);
    case "cxml": return cxmlConnector as Adapter<any>;
    case "push": return pushConnector;
    default: return null;
  }
}

class DbArticleStore implements ArticleStore {
  async get(p: string, s: string, ext: string) {
    const r = await prisma.article.findFirst({ where: { paper_id: stripRef(p), source_id: stripRef(s), external_id: ext } });
    return r ? (r.data as unknown as Article) : undefined;
  }
  async put(a: Article) {
    const paper_id = stripRef(a.paper_id), source_id = stripRef(a.source_id);
    const cols = { url: a.url, lang: a.lang, section: a.section, priority: a.priority, headline: a.headline, content_hash: a.content_hash, rev: a.rev, data: a as any, published_at: new Date(a.published_at) };
    await prisma.article.upsert({
      where: { paper_id_source_id_external_id: { paper_id, source_id, external_id: a.external_id } },
      create: { id: a.id, paper_id, source_id, external_id: a.external_id, ...cols, deleted_at: null },
      update: cols, // keeps deleted_at: a story an editor hid stays hidden when its source changes
    });
  }
}

/** Every ANI story of a paper, whichever ANI source brought it. One removed by the demo reset (story and source both) does not count. */
async function aniRows(paper_id: string, external_id?: string) {
  const sources = await prisma.source.findMany({ where: { paper_id, kind: "ani", origin: "import" } });
  const rows = await prisma.article.findMany({ where: { paper_id, source_id: { in: sources.map((s) => s.id) }, ...(external_id ? { external_id } : {}) } });
  const gone = new Set(sources.filter((s) => s.deleted_at).map((s) => s.id));
  return rows.filter((r) => !(r.deleted_at && gone.has(r.source_id)));
}

async function onFrozenPage(paper_id: string, article_id: string): Promise<boolean> {
  const on = await prisma.pageArticle.findMany({ where: { paper_id, article_id } });
  if (!on.length) return false;
  const pages = await prisma.page.findMany({ where: { id: { in: on.map((x) => x.page_id) }, deleted_at: null } });
  for (const id of new Set(pages.map((p) => p.edition_id)))
    if (editionFrozen((await prisma.edition.findUnique({ where: { id } })) ?? { id })) return true;
  return false;
}

/**
 * ANI XML: the article ID is the story's identity inside a PAPER, not inside one source. The same story from the feed and
 * from an uploaded file is one row; it moves to whichever source brought it last. Papers never share.
 */
class AniArticleStore implements ArticleStore {
  async get(p: string, s: string, ext: string) {
    const rows = await aniRows(stripRef(p), ext);
    const r = rows.find((x) => x.source_id === stripRef(s)) ?? rows.find((x) => !x.deleted_at) ?? rows[0];
    return r ? (r.data as unknown as Article) : undefined;
  }
  async put(a: Article) {
    const paper_id = stripRef(a.paper_id), source_id = stripRef(a.source_id);
    const cols = { source_id, url: a.url, lang: a.lang, section: a.section, priority: a.priority, headline: a.headline, content_hash: a.content_hash, rev: a.rev, data: a as any, published_at: new Date(a.published_at) };
    if (!(await prisma.article.findFirst({ where: { id: a.id, paper_id } }))) {
      await prisma.article.create({ data: { id: a.id, paper_id, external_id: a.external_id, ...cols, deleted_at: null } });
      return;
    }
    if (await onFrozenPage(paper_id, a.id)) throw new RejectError(`Story ${a.external_id} is on a frozen edition, so it was not changed.`);
    await prisma.article.update({ where: { id: a.id }, data: cols }); // keeps deleted_at: a story an editor hid stays hidden
  }
  /** A story that came again unchanged belongs to this source now as well. */
  async adopt(paper_id: string, a: Article, source_id: string) {
    if (stripRef(a.source_id) === source_id || (await onFrozenPage(paper_id, a.id))) return;
    await prisma.article.update({ where: { id: a.id }, data: { source_id, data: { ...a, source_id: sourceRef(source_id) } as any } });
  }
}

/** What the desk shows after a fetch. */
export function reportLine(r: SyncReport, more = 0): string {
  const briefs = r.articles.filter((a) => a.summary_only).length;
  const bare = r.articles.filter((a) => a.photo_note);
  const why = bare.length ? (bare.every((a) => a.photo_note === NO_BASE_NOTE) ? "no image base URL is set for this source" : bare.find((a) => a.photo_note !== NO_BASE_NOTE)!.photo_note!.replace(/^No photo: /, "").replace(/\.$/, "")) : "";
  return `ok: ${r.created} new, ${r.updated} changed, ${r.unchanged} same${briefs ? `, ${briefs} with only a short summary (set as briefs)` : ""}${bare.length ? `, ${bare.length} without a photo (${why})` : ""}${r.rejected.length ? `, ${r.rejected.length} left out (${r.rejected[0]!.reasons[0]})` : ""}${more ? `, ${more} more not read (at most ${LIMITS.storiesPerSync} stories a fetch)` : ""}`;
}

interface ImportConfig { url?: string; file?: string; credit?: string | null; image_base?: string | null }

/** A feed or file an editor imported: fetched only through the guard, cleaned, at most 50 stories. */
async function fetchImported(paper_id: string, src: { id: string; kind: string; config: unknown }): Promise<{ report: SyncReport; more: number }> {
  const cfg = src.config as ImportConfig;
  const ctx = { paperId: paperRef(paper_id), sourceId: sourceRef(src.id) };
  const limit = LIMITS.storiesPerSync;
  let kind = src.kind, xml: string | undefined, fetcher: Fetcher | undefined;
  if (cfg.url && (kind === "rss" || kind === "ani")) {
    const res = await new GuardedFetcher({ maxBytes: LIMITS.feedBytes }).get(cfg.url, { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" });
    kind = feedFormat(res.text); // by the root element, every time
    fetcher = { get: async () => res };
    if (kind === "ani") xml = res.text;
    if (kind !== src.kind) await prisma.source.update({ where: { id: src.id }, data: { kind } });
  } else if (cfg.file) xml = (await driver.get(cfg.file)).toString("utf8");
  if (kind === "rss") {
    const adapter = importedAdapter(createRssConnector(fetcher!), { kind: "rss", credit: cfg.credit });
    return { report: await syncSource(adapter, { url: cfg.url, limit }, undefined, ctx, new DbArticleStore(), { limit }), more: 0 };
  }
  if (kind === "cxml") return { report: await syncSource(importedAdapter(cxmlConnector as Adapter<any>, { kind: "cxml", credit: cfg.credit }), { xml }, undefined, ctx, new DbArticleStore(), { limit }), more: 0 };
  if (kind === "ani") {
    const store = new AniArticleStore();
    const known = cfg.image_base ? undefined : knownPhotos((await aniRows(paper_id)).map((r) => ({ ...(r.data as unknown as Article), external_id: r.external_id })));
    const report = await syncSource(importedAdapter(createAniConnector(), { kind: "ani", credit: cfg.credit }), { xml, image_base: cfg.image_base, known }, undefined, ctx, store, { limit });
    for (const a of report.articles) await store.adopt(paper_id, a, src.id);
    return { report, more: Math.max(0, parseAni(xml!).length - limit) };
  }
  throw new RejectError("Only feeds and XML files can be imported.");
}

async function queueAssets(paper_id: string, articles: Article[]) {
  for (const a of articles)
    for (const im of a.images)
      await enqueue("asset.fetch", paper_id, { article_id: a.id, asset_id: im.asset_id, src: im.src, caption: im.caption ?? null, credit: im.credit ?? null }, `asset:${im.asset_id}`);
}

/** Pull one source now. Safe to run twice: articles are upserted by (paper, source, external id) and the content hash decides if anything changed. */
export async function sourceSync(e: Envelope, job: JobCtx) {
  const src = await prisma.source.findFirst({ where: { id: e.payload.source_id, paper_id: e.paper_id, deleted_at: null } });
  if (!src) return;
  if (src.origin === "import") {
    try {
      const { report: r, more } = await fetchImported(e.paper_id, src);
      const now = await prisma.source.findFirst({ where: { id: src.id } });
      const ani = now?.kind === "ani";
      // ANI: pictures are asked for again even for unchanged stories (asking for one we hold does nothing)
      await queueAssets(e.paper_id, ani ? r.articles : r.events.map((x) => x.article));
      const file = (src.config as ImportConfig).file;
      await prisma.source.update({ where: { id: src.id }, data: { status: reportLine(r, more), last_sync_at: new Date(), ...(ani && file ? { config: { ...(now!.config as object), fetched: file } as any } : {}) } });
    } catch (err) {
      // a bad address or a bad file fails the same way every time: say why at once, no retries, nothing for the ops desk
      const final = err instanceof FetchError || err instanceof RejectError;
      if (final || job.final) await prisma.source.update({ where: { id: src.id }, data: { status: `error: ${plainError(err)}` } }).catch(() => {});
      if (!final) throw err;
    }
    return;
  }
  const adapter = adapterFor(src.kind);
  try {
    if (!adapter) throw new Error(`We do not know a source kind called "${src.kind}".`);
    const r = await syncSource(adapter, src.config, (src.mapping as any) ?? undefined, { paperId: paperRef(e.paper_id), sourceId: sourceRef(src.id) }, new DbArticleStore());
    await queueAssets(e.paper_id, r.events.map((x) => x.article));
    await prisma.source.update({ where: { id: src.id }, data: { status: `ok: ${r.created} new, ${r.updated} changed, ${r.unchanged} same${r.rejected.length ? `, ${r.rejected.length} rejected` : ""}`, last_sync_at: new Date() } });
    if (r.rejected.length) console.log(`source ${src.id}: rejected`, JSON.stringify(r.rejected.slice(0, 3)));
  } catch (err) {
    if (job.final) await prisma.source.update({ where: { id: src.id }, data: { status: `error: ${plainError(err)}` } }).catch(() => {});
    throw err;
  }
}
