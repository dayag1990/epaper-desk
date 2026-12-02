import sharp from "sharp";
import { LIMITS, safeGet } from "@epaper/connectors";
import { prisma } from "../db.js";
import { storeFile, type JobCtx } from "../ctx.js";
import type { Envelope } from "../main.js";

const MAX_BYTES = 25 * 1024 * 1024;

/** Guarded unless we can show the story came from a source set up on the server. */
async function isImported(paper_id: string, article_id?: string | null): Promise<boolean> {
  const a = article_id ? await prisma.article.findFirst({ where: { id: article_id, paper_id } }) : null;
  if (!a) return true;
  const s = await prisma.source.findFirst({ where: { id: a.source_id, paper_id } });
  return !s || s.origin === "import";
}

/** Fetch one picture into the files store (the original is kept untouched) and record its size. Same address twice = same asset. */
export async function fetchAsset(paper_id: string, p: { article_id?: string | null; asset_id: string; src: string; caption?: string | null; credit?: string | null }) {
  const have = await prisma.asset.findUnique({ where: { paper_id_asset_id: { paper_id, asset_id: p.asset_id } } });
  if (have?.status === "ready" && have.src_url === p.src) return have;
  let buf: Buffer;
  if (await isImported(paper_id, p.article_id)) {
    // an address out of somebody's feed: only through the guard, at most 8 MB
    buf = (await safeGet(p.src, { maxBytes: LIMITS.imageBytes, accept: "image/*", what: "picture" })).body;
  } else {
    // sources set up on the server itself (they may live on this machine's own network)
    const res = await fetch(p.src, { headers: { "user-agent": "EPaperDesk/0.1", accept: "image/*" }, redirect: "follow", signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`The picture at ${new URL(p.src).host} answered with error ${res.status}.`);
    buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) throw new Error("That picture is too big (over 25 MB).");
  }
  const meta = await sharp(buf).metadata();
  const ext = meta.format === "jpeg" ? "jpg" : meta.format === "png" ? "png" : meta.format === "webp" ? "webp" : null;
  if (!ext || !meta.width || !meta.height) throw new Error("That file is not a JPEG, PNG or WebP picture.");
  const f = await storeFile(paper_id, "original", ext, buf);
  const thumb = await storeFile(paper_id, "thumb", "webp", await sharp(buf).resize({ width: 800, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer());
  const data = { article_id: p.article_id ?? null, src_url: p.src, orig_key: f.key, w: meta.width, h: meta.height, hash: f.hash, status: "ready", error: null, derivatives: { "800": thumb.key } as any, caption: p.caption ?? null, credit: p.credit ?? null };
  return prisma.asset.upsert({ where: { paper_id_asset_id: { paper_id, asset_id: p.asset_id } }, create: { paper_id, asset_id: p.asset_id, kind: "photo", ...data }, update: data });
}

export async function assetFetch(e: Envelope, job: JobCtx) {
  try {
    await fetchAsset(e.paper_id, e.payload as any);
  } catch (err) {
    // a missing or refused picture in an imported feed is normal: note it and let the story run without it
    const imported = await isImported(e.paper_id, (e.payload as { article_id?: string }).article_id).catch(() => false);
    if (job.final || imported) await prisma.asset.upsert({ where: { paper_id_asset_id: { paper_id: e.paper_id, asset_id: e.payload.asset_id } }, create: { paper_id: e.paper_id, asset_id: e.payload.asset_id, src_url: e.payload.src, status: "failed", error: (err as Error).message }, update: { status: "failed", error: (err as Error).message } }).catch(() => {});
    if (imported) return;
    throw err;
  }
}
