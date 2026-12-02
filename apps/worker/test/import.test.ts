import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeFake, type Fake } from "../../api/test/fake-prisma.js";

const h = vi.hoisted(() => ({ db: undefined as any, jobs: [] as any[] }));
vi.hoisted(() => { process.env.FILES_ROOT = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "w2-wrk-")); });
vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : h.db[k as string]) }) }));

import { articlesForRender, driver, setBoss, storeFile } from "../src/ctx.js";
import { sourceSync } from "../src/jobs/ingest.js";
import { assetFetch, fetchAsset } from "../src/jobs/assets.js";
import { editionAutoplan, pageFit } from "../src/jobs/layout.js";

const P = "aaaaaaaa-0000-4000-8000-000000000001";
const FROZEN_ED = "914a0f09-e3de-45e5-905c-e2eefa2f76a3";
let db: Fake;
let server: Server, origin: string;
const hits: string[] = [];
const FEED = () => `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/"><channel>
<item><guid>1</guid><link>https://news.example/1</link><title>Long</title><content:encoded><![CDATA[<p>${"word ".repeat(150)}</p><script>x()</script>]]></content:encoded><media:content url="${origin}/p.jpg"/></item>
<item><guid>2</guid><link>https://news.example/2</link><title>Short</title><description>A line.</description></item></channel></rss>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === "/feed") return void res.writeHead(200, { "content-type": "application/rss+xml" }).end(FEED());
    if (req.url === "/huge.jpg") return void res.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.alloc(8 * 1024 * 1024 + 10));
    if (req.url === "/to-inside.jpg") return void res.writeHead(302, { location: "http://169.254.169.254/x" }).end();
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => void server.close());
beforeEach(() => {
  db = makeFake(); h.db = db; h.jobs = []; hits.length = 0;
  setBoss({ send: async (q: string, d: any) => (h.jobs.push({ q, ...d }), "j") } as never);
  process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS = origin.slice(7);
});

const env = (type: string, payload: any) => ({ type, paper_id: P, payload, idempotency_key: "k" });
const mkSource = (extra: any = {}) => db.source.create({ data: { id: "11111111-0000-4000-8000-000000000001", paper_id: P, kind: "rss", name: "s", config: { url: `${origin}/feed` }, origin: "import", status: "syncing", last_sync_at: null, ...extra } });

describe("fetching an imported source", () => {
  it("brings the stories in cleaned, marks summaries, queues the pictures and says what arrived", async () => {
    const s = await mkSource();
    await sourceSync(env("source.sync", { source_id: s.id }), { final: false });
    expect(db.source.rows[0]!.status).toBe("ok: 2 new, 0 changed, 0 same, 1 with only a short summary (set as briefs)");
    expect(db.article.rows).toHaveLength(2);
    expect(JSON.stringify(db.article.rows)).not.toContain("x()");
    expect(h.jobs.filter((j) => j.type === "asset.fetch")).toHaveLength(1);
  });
  it("a private address is refused at once: plain words, no retry, nothing for the ops desk", async () => {
    delete process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS;
    const s = await mkSource();
    await expect(sourceSync(env("source.sync", { source_id: s.id }), { final: false })).resolves.toBeUndefined();
    expect(db.source.rows[0]!.status).toMatch(/^error: .*private network/);
    expect(hits).toEqual([]);
  });
  it("reads an uploaded XML file from the files store", async () => {
    const xml = '<?xml version="1.0"?><content><section id="1" type="Main"><context type="story"><p type="Story-head">Hello</p><p type="Story-body">Body words here.</p></context></section></content>';
    const f = await storeFile(P, "import", "cxml", Buffer.from(xml));
    const s = await mkSource({ kind: "cxml", config: { file: f.key } });
    await sourceSync(env("source.sync", { source_id: s.id }), { final: false });
    expect(db.source.rows[0]!.status).toBe("ok: 1 new, 0 changed, 0 same");
    expect(await driver.exists(f.key)).toBe(true);
  });
});

describe("pictures of imported stories", () => {
  const art = async (origin_: string | null) => {
    const s = await mkSource({ origin: origin_ });
    await db.article.create({ data: { id: "art_1", paper_id: P, source_id: s.id, data: {} } });
    return s;
  };
  it("go through the guard: private addresses, redirects to them and files over 8 MB are refused", async () => {
    await art("import");
    delete process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS;
    await expect(fetchAsset(P, { article_id: "art_1", asset_id: "ast_A", src: `${origin}/p.jpg` })).rejects.toThrow(/private network/);
    expect(hits).toEqual([]);
    process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS = origin.slice(7);
    await expect(fetchAsset(P, { article_id: "art_1", asset_id: "ast_B", src: `${origin}/to-inside.jpg` })).rejects.toThrow(/private network/);
    await expect(fetchAsset(P, { article_id: "art_1", asset_id: "ast_C", src: `${origin}/huge.jpg` })).rejects.toThrow(/8 MB/);
    // a failure is noted on the picture and the job ends quietly
    await expect(assetFetch(env("asset.fetch", { article_id: "art_1", asset_id: "ast_C", src: `${origin}/huge.jpg` }), { final: false })).resolves.toBeUndefined();
    expect(db.asset.rows[0]).toMatchObject({ status: "failed" });
  });
  it("a story nobody can place is guarded too", async () => {
    delete process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS;
    await expect(fetchAsset(P, { asset_id: "ast_D", src: `${origin}/p.jpg` })).rejects.toThrow(/private network/);
  });
  it("never leave the renderer to fetch them: an unheld picture of an imported story is left out", async () => {
    const mine = "src_11111111-0000-4000-8000-000000000001";
    await art("import");
    const mk = (source_id: string) => ({ source_id, images: [{ asset_id: "ast_X", src: "http://169.254.169.254/a.jpg" }] }) as never;
    const [a, b] = await articlesForRender(P, [mk(mine), mk("src_server-made")]);
    expect(a!.images).toEqual([]);
    expect(b!.images).toHaveLength(1);
  });
});

describe("the frozen edition in the queues", () => {
  it("planning and refitting jobs leave it alone", async () => {
    await db.edition.create({ data: { id: FROZEN_ED, paper_id: P, date: new Date("2026-12-03"), status: "planned", template_set: "broadsheet-en" } });
    const before = JSON.stringify(db.edition.rows);
    await editionAutoplan(env("edition.autoplan", { edition_id: FROZEN_ED }));
    const page = await db.page.create({ data: { paper_id: P, edition_id: FROZEN_ED, no: 1, rev: 1, edition: { id: FROZEN_ED } } });
    await pageFit(env("page.fit", { page_id: page.id, rev: 1 }));
    expect(JSON.stringify(db.edition.rows)).toBe(before);
    expect(db.page.rows[0]!.rev).toBe(1);
  });
});
