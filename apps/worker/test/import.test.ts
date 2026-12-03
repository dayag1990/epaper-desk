import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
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
const ANI = readFileSync(fileURLToPath(new URL("../../../fixtures/ani-sample.xml", import.meta.url)), "utf8");
let aniBody = ANI;
let jpeg: Buffer;
const FEED = () => `<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:media="http://search.yahoo.com/mrss/"><channel>
<item><guid>1</guid><link>https://news.example/1</link><title>Long</title><content:encoded><![CDATA[<p>${"word ".repeat(150)}</p><script>x()</script>]]></content:encoded><media:content url="${origin}/p.jpg"/></item>
<item><guid>2</guid><link>https://news.example/2</link><title>Short</title><description>A line.</description></item></channel></rss>`;

beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(req.url!);
    if (req.url === "/ani") return void res.writeHead(200, { "content-type": "text/xml" }).end(aniBody);
    if (req.url === "/pics/ANI-20261203000101.jpg") return void res.writeHead(200, { "content-type": "image/jpeg" }).end(jpeg);
    if (req.url === "/feed") return void res.writeHead(200, { "content-type": "application/rss+xml" }).end(FEED());
    if (req.url === "/huge.jpg") return void res.writeHead(200, { "content-type": "image/jpeg" }).end(Buffer.alloc(8 * 1024 * 1024 + 10));
    if (req.url === "/to-inside.jpg") return void res.writeHead(302, { location: "http://169.254.169.254/x" }).end();
    res.writeHead(404).end();
  });
  jpeg = await sharp({ create: { width: 64, height: 40, channels: 3, background: "#888888" } }).jpeg().toBuffer();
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

describe("ANI XML", () => {
  const Q = "cccccccc-0000-4000-8000-000000000003";
  const FILE = "22222222-0000-4000-8000-000000000002", WIRE = "33333333-0000-4000-8000-000000000003", OTHER = "44444444-0000-4000-8000-000000000004";
  beforeEach(() => { aniBody = ANI; });
  const fileSource = async (xml: string, extra: any = {}, paper = P, id = FILE) => {
    const f = await storeFile(paper, "import", "xml", Buffer.from(xml));
    const have = db.source.rows.find((s) => s.id === id);
    if (have) { have.config = { ...have.config, file: f.key, ...extra }; return have; }
    return db.source.create({ data: { id, paper_id: paper, kind: "ani", name: "ANI XML uploads", config: { file: f.key, ...extra }, origin: "import", status: "newfile", last_sync_at: null } });
  };
  const feedSource = (extra: any = {}, kind = "ani") => db.source.create({ data: { id: WIRE, paper_id: P, kind, name: "wire", config: { url: `${origin}/ani`, ...extra }, origin: "import", status: "syncing", last_sync_at: null } });
  const sync = async (source_id: string, paper = P) => {
    await sourceSync({ ...env("source.sync", { source_id }), paper_id: paper }, { final: false });
    return db.source.rows.find((s) => s.id === source_id)!.status as string;
  };
  const only = () => { expect(db.article.rows).toHaveLength(1); return db.article.rows[0]!; };

  it("a file: the story arrives without a photo and the result says why; the file is marked fetched", async () => {
    await fileSource(ANI);
    expect(await sync(FILE)).toBe("ok: 1 new, 0 changed, 0 same, 1 without a photo (no image base URL is set for this source)");
    const a = only();
    expect(a).toMatchObject({ external_id: "990000101", section: "national", source_id: FILE });
    expect(a.data).toMatchObject({ dateline: "New Delhi [India], December 3 (ANI):", byline: "ANI", images: [] });
    expect(db.source.rows[0]!.config.fetched).toBe(db.source.rows[0]!.config.file);
    expect(h.jobs).toHaveLength(0);
  });
  it("the same file again and a corrected one: one story, updated in place", async () => {
    await fileSource(ANI);
    await sync(FILE);
    const id = only().id;
    expect(await sync(FILE)).toMatch(/^ok: 0 new, 0 changed, 1 same/);
    await fileSource(ANI.replace("40 night boats", "42 night boats"));
    expect(await sync(FILE)).toMatch(/^ok: 0 new, 1 changed, 0 same/);
    expect(only()).toMatchObject({ id, rev: 2 });
    expect(only().headline).toContain("42 night boats");
  });
  it("the feed first, then an uploaded file (and back): never a second copy, the story follows the latest source", async () => {
    await feedSource();
    expect(await sync(WIRE)).toMatch(/^ok: 1 new/);
    const id = only().id;
    await fileSource(ANI);
    expect(await sync(FILE)).toMatch(/^ok: 0 new, 0 changed, 1 same/);
    expect(only()).toMatchObject({ id, source_id: FILE, data: expect.objectContaining({ source_id: `src_${FILE}` }) });
    aniBody = ANI.replace("40 night boats", "44 night boats");
    expect(await sync(WIRE)).toMatch(/^ok: 0 new, 1 changed/);
    expect(only()).toMatchObject({ id, source_id: WIRE });
  });
  it("different papers keep their own copy", async () => {
    await fileSource(ANI);
    await fileSource(ANI, {}, Q, OTHER);
    await sync(FILE);
    expect(await sync(OTHER, Q)).toMatch(/^ok: 1 new/);
    expect(db.article.rows.map((a) => a.paper_id).sort()).toEqual([P, Q]);
  });
  it("setting the image base URL later adds the photo; a source without one never takes it away", async () => {
    await fileSource(ANI);
    await sync(FILE);
    await fileSource(ANI, { image_base: `${origin}/pics/` });
    expect(await sync(FILE)).toBe("ok: 0 new, 1 changed, 0 same");
    const src = `${origin}/pics/ANI-20261203000101.jpg`;
    expect(only().data.images[0]).toMatchObject({ src, credit: "ANI", caption: "Fictional minister Meera Vantage (File Photo/ANI)" });
    expect(only().data.photo_note).toBeUndefined();
    const job = h.jobs.find((j) => j.type === "asset.fetch")!;
    expect(job.payload.src).toBe(src);
    // the picture comes through the guard (the test list stands in for a public address) ...
    await assetFetch(env("asset.fetch", job.payload), { final: false });
    expect(db.asset.rows[0]).toMatchObject({ status: "ready", w: 64, h: 40, credit: "ANI" });
    // ... and the feed, which has no base, keeps it
    await feedSource();
    expect(await sync(WIRE)).toMatch(/^ok: 0 new, 0 changed, 1 same$/);
    expect(only().data.images[0].src).toBe(src);
  });
  it("a photo base that points inside the network is refused when fetched: the story stays, without the picture", async () => {
    delete process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS;
    await fileSource(ANI, { image_base: `${origin}/pics/` });
    await sync(FILE);
    await assetFetch(env("asset.fetch", h.jobs[0]!.payload), { final: false });
    expect(db.asset.rows[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/private network/) });
    expect(hits).toEqual([]);
    only();
  });
  it("a feed address inside the network is refused, and anything that is not a known format gets the owner's words", async () => {
    aniBody = "<stories/>";
    await feedSource();
    expect(await sync(WIRE)).toBe("error: Unknown format. Supported: ContentXML/BlinkCMS, RSS/Atom, ANI XML.");
    delete process.env.IMPORT_TEST_ALLOW_PRIVATE_HOSTS;
    hits.length = 0;
    expect(await sync(WIRE)).toMatch(/^error: .*private network/);
    expect(hits).toEqual([]);
  });
  it("an address that starts giving ANI XML is read as ANI", async () => {
    await feedSource({}, "rss");
    expect(await sync(WIRE)).toMatch(/^ok: 1 new/);
    expect(db.source.rows[0]!.kind).toBe("ani");
  });
  it("a removed source: the story is still updated, not doubled. After the demo reset (both marked removed) it comes in afresh", async () => {
    await feedSource();
    await sync(WIRE);
    db.source.rows[0]!.deleted_at = new Date();
    await fileSource(ANI);
    expect(await sync(FILE)).toMatch(/^ok: 0 new/);
    only();
    for (const r of [...db.source.rows, ...db.article.rows]) r.deleted_at = new Date();
    await fileSource(ANI, {}, P, OTHER);
    expect(await sync(OTHER)).toMatch(/^ok: 1 new/);
    expect(db.article.rows.filter((a) => !a.deleted_at)).toHaveLength(1);
  });
  it("a story an editor hid stays hidden when it comes again", async () => {
    await fileSource(ANI);
    await sync(FILE);
    db.article.rows[0]!.deleted_at = new Date();
    await fileSource(ANI.replace("40 night boats", "45 night boats"));
    await sync(FILE);
    expect(only().deleted_at).toBeTruthy();
  });
  it("a story on a page of a frozen edition is not changed", async () => {
    await fileSource(ANI);
    await sync(FILE);
    const a = only(), before = JSON.stringify(a);
    await db.edition.create({ data: { id: FROZEN_ED, paper_id: P } });
    const page = await db.page.create({ data: { paper_id: P, edition_id: FROZEN_ED, no: 1 } });
    await db.pageArticle.create({ data: { page_id: page.id, paper_id: P, article_id: a.id } });
    await fileSource(ANI.replace("40 night boats", "46 night boats"));
    expect(await sync(FILE)).toMatch(/1 left out \(Story 990000101 is on a frozen edition/);
    expect(JSON.stringify(db.article.rows[0])).toBe(before);
  });
  it("at most 50 stories a fetch, and it says how many were not read", async () => {
    const many = "<articles>" + Array.from({ length: 53 }, (_, i) => `<article ID="${i}"><headline>H${i}</headline><content><p>Text ${i}.</p></content></article>`).join("") + "</articles>";
    await fileSource(many);
    expect(await sync(FILE)).toBe("ok: 50 new, 0 changed, 0 same, 3 more not read (at most 50 stories a fetch)");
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
