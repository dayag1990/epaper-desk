import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { makeFake, type Fake } from "./fake-prisma.js";

const h = vi.hoisted(() => ({ db: undefined as any, jobs: [] as any[] }));
vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : h.db[k as string]) }) }));
vi.mock("../src/lib/enqueue.js", () => ({ enqueue: async (type: string, paper: string, payload: any) => (h.jobs.push({ type, paper, payload }), { id: "j1", queue: "q" }), emitWebhook: async () => {} }));
vi.mock("../src/queue.js", () => ({ getBoss: async () => ({}), ensureQueues: async () => {}, JOB_TYPES: { noop: "ingest" }, QUEUES: ["ingest"], deadName: (q: string) => q, retryOptions: () => ({}) }));
vi.mock("../src/events.js", () => ({ hub: { start() {}, async stop() {} }, publishEvent: async () => {} }));

import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { buildApp } from "../src/app.js";
import { importRoutes, type ImportDeps } from "../src/routes/import.js";
import { FsDriver } from "../src/files/index.js";
import { hashToken } from "../src/auth.js";
import { ApiError } from "../src/errors.js";
import { resetLimits } from "../src/lib/ratelimit.js";
import { chooseStories, PAGE_UNITS } from "../src/lib/importplan.js";
import { frozenConf } from "../src/lib/frozen.js";

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const FROZEN_ED = "914a0f09-e3de-45e5-905c-e2eefa2f76a3";
const FROZEN_EP = "cbc74b45-2b0b-4e87-865a-2f35c89bab45";
const PUBLIC = { "x-public-papers": "riverton-herald", "x-public-origin": "https://paper.formedesk.com" };
const SAMPLE = readFileSync(fileURLToPath(new URL("../../../fixtures/blinkcms-poc.cxml", import.meta.url)));
const ANI = readFileSync(fileURLToPath(new URL("../../../fixtures/ani-sample.xml", import.meta.url)), "utf8");
const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Village Voice</title>
<item><guid>1</guid><link>https://news.example/1</link><title>Long one</title><content:encoded><![CDATA[<p>${"word ".repeat(150)}</p>]]></content:encoded></item>
<item><guid>2</guid><link>https://news.example/2</link><title>Short one</title><description>Just a line.</description></item></channel></rss>`;

let db: Fake;
const files = new FsDriver(mkdtempSync(path.join(tmpdir(), "w2-imp-")));
const guard: ImportDeps["guard"] = {
  allow: [],
  timeoutMs: 80,
  resolve: async (host) => [{ address: ({ "news.example": "93.184.216.34", "slow.example": "93.184.216.35", "inside.example": "10.0.0.9" } as Record<string, string>)[host] ?? "93.184.216.36", family: 4 }],
  transport: async ({ url }) => {
    if (url.host === "slow.example") return new Promise(() => {});
    const body = url.pathname === "/ani" ? ANI : url.pathname === "/ani-empty" ? "<articles/>" : url.pathname === "/other-xml" ? "<stories><story/></stories>" : url.pathname === "/json" ? '{"a":1}' : url.pathname === "/feed" ? FEED : url.pathname === "/page" ? "<!doctype html><html><body>hi</body></html>" : url.pathname === "/huge" ? "x".repeat(6 * 1024 * 1024) : url.pathname === "/empty" ? '<rss version="2.0"><channel></channel></rss>' : null;
    const redirect = url.pathname === "/to-metadata";
    return { status: redirect ? 302 : body == null ? 404 : 200, headers: redirect ? { location: "http://169.254.169.254/latest/meta-data/" } : {}, body: Readable.from([Buffer.from(body ?? "")]), close() {} };
  },
};

async function user(n: string, paper: string, role: string) {
  const id = randomUUID();
  await db.user.create({ data: { id, email: `${n}@x.test`, name: n, pw_hash: "x" } });
  await db.membership.create({ data: { user_id: id, paper_id: paper, role } });
  await db.session.create({ data: { token_hash: hashToken(`tok-${n}`), user_id: id, paper_id: paper, expires_at: new Date(Date.now() + 1e7), revoked_at: null } });
}
const as = (n: string, extra: Record<string, string> = PUBLIC) => ({ cookie: `epaper_session=tok-${n}`, ...extra });

async function importApp() {
  const a = Fastify();
  a.setValidatorCompiler(validatorCompiler); a.setSerializerCompiler(serializerCompiler);
  await a.register(cookie);
  a.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_r, b, done) => done(null, b));
  a.setErrorHandler((err: any, _q, reply) => reply.status(err instanceof ApiError ? err.status : err.statusCode ?? 500).send({ code: err.code, message: err.message }));
  await a.register(async (s) => importRoutes(s.withTypeProvider<ZodTypeProvider>() as any, files, { guard }));
  await a.ready();
  return a;
}
let a: Awaited<ReturnType<typeof importApp>>;
const add = (url: string, who = "ed") => a.inject({ method: "POST", url: "/v1/import/feeds", headers: as(who), payload: { url } });
const upload = (data: Buffer | string, who = "ed") => a.inject({ method: "POST", url: "/v1/import/files?filename=poc.cxml", headers: { ...as(who), "content-type": "application/octet-stream" }, payload: Buffer.from(data) });
const mkSource = (paper_id: string, extra: Record<string, unknown> = {}) => db.source.create({ data: { paper_id, kind: "rss", name: "s", config: { url: `https://news.example/${randomUUID()}` }, origin: "import", status: "idle", last_sync_at: null, ...extra } });
const mkArticle = (paper_id: string, source_id: string, n: number, extra: Record<string, unknown> = {}) =>
  db.article.create({ data: { id: `art_${n}${source_id.slice(0, 4)}`, paper_id, source_id, data: { id: `art_${n}${source_id.slice(0, 4)}`, headline: `H${n}`, script: "Latn", lang: "en", priority: 50, images: [], published_at: "2026-12-02T10:00:00Z", body: [{ t: "p", text: "word ".repeat(100) }], ...extra } } });

beforeEach(async () => {
  db = makeFake(); h.db = db; h.jobs = []; resetLimits();
  for (const [id, slug] of [[A, "riverton-herald"], [B, "other"]]) await db.paper.create({ data: { id, slug, name: slug, lang: "en", script: "Latn" } });
  await user("ed", A, "editor"); await user("own", A, "owner"); await user("view", A, "viewer"); await user("sub", A, "sub"); await user("des", A, "designer"); await user("other", B, "editor");
  a = await importApp();
});

describe("who may import", () => {
  const writes = (id: string) => [
    { method: "GET" as const, url: "/v1/import" },
    { method: "POST" as const, url: "/v1/import/feeds", payload: { url: "https://news.example/feed" } },
    { method: "POST" as const, url: "/v1/import/files", payload: {} },
    { method: "POST" as const, url: `/v1/import/sources/${id}/sync` },
    { method: "POST" as const, url: `/v1/import/sources/${id}/image-base`, payload: { image_base: "" } },
    { method: "DELETE" as const, url: `/v1/import/sources/${id}` },
    { method: "POST" as const, url: "/v1/import/editions", payload: { source_ids: [id] } },
  ];
  it("only a signed-in editor or owner: nobody, viewer, sub and designer are refused on every route", async () => {
    const s = await mkSource(A);
    for (const w of writes(s.id)) {
      expect((await a.inject({ ...w, headers: PUBLIC })).statusCode, w.url).toBe(401);
      for (const who of ["view", "sub", "des"]) expect((await a.inject({ ...w, headers: as(who) })).statusCode, `${who} ${w.url}`).toBe(403);
    }
    expect(db.source.rows[0]!.deleted_at).toBeNull();
    expect(h.jobs).toHaveLength(0);
  });
  it("only their own paper: another paper's source does not exist, and a server-made source cannot be touched", async () => {
    const mine = await mkSource(A), server = await mkSource(A, { origin: null });
    for (const [who, id] of [["other", mine.id], ["ed", server.id]] as const)
      for (const w of writes(id).slice(3)) expect((await a.inject({ ...w, headers: as(who) })).statusCode, `${who} ${w.url}`).toBe(404);
    const list = (await a.inject({ url: "/v1/import", headers: as("other") })).json();
    expect(list.sources).toEqual([]);
  });
});

describe("adding a feed", () => {
  it("checks it first and says what is in it", async () => {
    const r = await add("https://news.example/feed");
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ name: "Village Voice", found: 2, summaries_only: 1 });
    expect(db.source.rows[0]).toMatchObject({ paper_id: A, kind: "rss", origin: "import" });
    expect((await add("https://news.example/feed")).json().code).toBe("already_added");
  });
  it.each([
    ["ftp://news.example/feed", "bad_url", /http/],
    ["nonsense", "bad_url", /http/],
    ["http://127.0.0.1:8100/v1/me", "blocked_address", /private network/],
    ["http://169.254.169.254/latest/meta-data/", "blocked_address", /private network/],
    ["http://[::ffff:127.0.0.1]/", "blocked_address", /private network/],
    ["http://localhost/feed", "blocked_address", /private network/],
    ["http://inside.example/feed", "blocked_address", /private network/],
    ["https://news.example/to-metadata", "blocked_address", /private network/],
    ["https://news.example/page", "not_a_feed", /not an RSS or Atom feed/],
    ["https://news.example/huge", "too_big", /5 MB/],
    ["https://slow.example/feed", "timeout", /took too long/],
    ["https://news.example/nothing", "not_found", /nothing at/],
    ["https://news.example/empty", "empty_feed", /no stories/],
  ])("%s -> %s in plain words, nothing saved", async (url, code, words) => {
    const r = await add(url);
    expect(r.json().code).toBe(code);
    expect(r.json().message).toMatch(words);
    expect(db.source.rows).toHaveLength(0);
  });
  it("at most 10 sources per paper", async () => {
    for (let i = 0; i < 10; i++) await mkSource(A, i < 2 ? { origin: null } : {});
    const r = await add("https://news.example/feed");
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("too_many_sources");
    expect((await upload(SAMPLE)).json().code).toBe("too_many_sources");
  });
});

describe("uploading XML", () => {
  it("takes the BlinkCMS sample and keeps the file in the files store", async () => {
    const r = await upload(SAMPLE);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ found: 9, rejected: 0 });
    const cfg = db.source.rows[0]!.config;
    expect(cfg.filename).toBe("poc.cxml");
    expect((await files.get(cfg.file)).toString("utf8")).toContain("tps:content");
    expect(JSON.stringify(cfg)).not.toContain("tps:");
  });
  it("refuses a DOCTYPE, broken XML, other XML, nothing and more than 10 MB", async () => {
    const dtd = await upload('<?xml version="1.0"?><!DOCTYPE content [<!ENTITY x SYSTEM "file:///etc/passwd">]><content/>');
    expect(dtd.json().message).toMatch(/DOCTYPE or ENTITY/);
    expect((await upload("<content><section>")).json().code).toBe("bad_xml");
    expect((await upload("<rss/>")).json().message).toMatch(/Not a ContentXML file/);
    expect((await upload("")).statusCode).toBe(400);
    const big = await upload(Buffer.alloc(10 * 1024 * 1024 + 1, 32));
    expect(big.statusCode).toBe(413);
    expect(big.json().message).toMatch(/10 MB/);
    expect(db.source.rows).toHaveLength(0);
  });
});

describe("ANI XML", () => {
  const UNKNOWN = "Unknown format. Supported: ContentXML/BlinkCMS, RSS/Atom, ANI XML.";
  const up = (xml: string, q = "", who = "ed") => a.inject({ method: "POST", url: `/v1/import/files?filename=ani.xml${q}`, headers: { ...as(who), "content-type": "application/octet-stream" }, payload: Buffer.from(xml) });
  const base = (id: string, image_base: string, who = "ed") => a.inject({ method: "POST", url: `/v1/import/sources/${id}/image-base`, headers: as(who), payload: { image_base } });
  const list = async () => (await a.inject({ url: "/v1/import", headers: as("ed") })).json().sources;

  it("a feed address that returns ANI XML is known by its root element", async () => {
    const r = await add("https://news.example/ani");
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ name: "ANI feed (news.example)", kind: "ani", found: 1, no_photo: 1, photo_note: expect.stringMatching(/no image base URL/) });
    expect(db.source.rows[0]).toMatchObject({ kind: "ani", origin: "import" });
    expect(db.source.rows[0]!.config.image_base).toBeUndefined();
  });
  it("with an image base URL nothing is without a photo, and the setting is kept", async () => {
    const r = await a.inject({ method: "POST", url: "/v1/import/feeds", headers: as("ed"), payload: { url: "https://news.example/ani", image_base: "https://news.example/pics" } });
    expect(r.json()).toMatchObject({ found: 1, no_photo: 0 });
    expect((await list())[0]).toMatchObject({ kind: "ani", image_base: "https://news.example/pics/" });
  });
  it.each([
    ["https://news.example/other-xml", "unknown_format", UNKNOWN],
    ["https://news.example/json", "unknown_format", UNKNOWN],
  ])("%s -> the owner's words", async (url, code, words) => {
    expect((await add(url)).json()).toMatchObject({ code, message: words });
    expect(db.source.rows).toHaveLength(0);
  });
  it("an empty ANI feed and an unknown file say so", async () => {
    expect((await add("https://news.example/ani-empty")).json().code).toBe("empty_feed");
    for (const x of ["<stories/>", "plain words", "<article ID='1'/>"]) expect((await up(x)).json()).toMatchObject({ code: "unknown_format", message: UNKNOWN });
    expect((await up('<!DOCTYPE articles [<!ENTITY x SYSTEM "file:///etc/passwd">]><articles/>')).json().message).toMatch(/DOCTYPE or ENTITY/);
    expect((await up("<articles><article>")).json().code).toBe("bad_xml");
    expect((await up("<articles/>")).json().code).toBe("no_stories");
    expect(db.source.rows).toHaveLength(0);
  });
  it("an upload without a base says the story comes without a photo", async () => {
    const r = await up(ANI);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ name: "ANI XML uploads", kind: "ani", found: 1, replaced: false, already: 0, no_photo: 1, over_limit: 0 });
    expect(db.source.rows[0]).toMatchObject({ kind: "ani" });
    expect((await list())[0]).toMatchObject({ health: { text: 'Nothing fetched yet. Press "Sync now".' } });
  });
  it("a paper has one ANI upload source: the next file goes into it and keeps its image base URL", async () => {
    const first = (await up(ANI, "&image_base=https%3A%2F%2Fnews.example%2Fpics")).json();
    const s = db.source.rows[0]!;
    s.config = { ...s.config, fetched: s.config.file };
    const next = await up(ANI.replace("40 night boats", "42 night boats"));
    expect(next.json()).toMatchObject({ id: first.id, replaced: true, no_photo: 0 });
    expect(db.source.rows).toHaveLength(1);
    expect(db.source.rows[0]).toMatchObject({ status: "newfile", config: { image_base: "https://news.example/pics/" } });
    expect((await files.get(db.source.rows[0]!.config.file)).toString()).toContain("42 night boats");
    // another paper gets its own
    expect((await up(ANI, "", "other")).json()).toMatchObject({ replaced: false, already: 0 });
    expect(db.source.rows).toHaveLength(2);
  });
  it("a file that was never fetched is only replaced by one that still holds its stories", async () => {
    await up(ANI);
    const r = await up(ANI.replace('ID="990000101"', 'ID="990000102"'));
    expect(r.json()).toMatchObject({ code: "not_fetched_yet", message: expect.stringMatching(/Sync now/) });
    expect((await up(ANI.replace("40 night boats", "41 night boats"))).statusCode).toBe(201);
  });
  it("says how many stories are already in the paper", async () => {
    const s = await mkSource(A, { kind: "ani" });
    await db.article.create({ data: { id: "art_x", paper_id: A, source_id: s.id, external_id: "990000101", data: {} } });
    expect((await up(ANI)).json()).toMatchObject({ already: 1 });
  });
  it("the image base URL can be set, changed and removed; only for ANI, only your own, only public web addresses", async () => {
    const id = (await up(ANI)).json().id;
    expect((await base(id, "https://news.example/pics")).json()).toEqual({ ok: true, image_base: "https://news.example/pics/" });
    for (const bad of ["ftp://news.example/", "pictures", "http://127.0.0.1/p/", "http://localhost/p/", "http://169.254.169.254/", "http://inside.example/p/", "https://news.example/p?x=1"]) {
      const r = await base(id, bad);
      expect(r.statusCode, bad).toBe(400);
      expect(r.json().code).toBe("bad_image_base");
    }
    expect((await up(ANI, "&image_base=http%3A%2F%2F10.0.0.1%2F")).json().code).toBe("bad_image_base");
    expect(db.source.rows[0]!.config.image_base).toBe("https://news.example/pics/");
    expect((await base(id, "")).json().image_base).toBeNull();
    expect(db.source.rows[0]!.config.image_base).toBeUndefined();
    expect(db.source.rows[0]!.config.filename).toBe("ani.xml");
    const rss = await mkSource(A);
    expect((await base(rss.id, "https://news.example/")).json().code).toBe("not_ani");
    expect((await base(id, "https://news.example/", "view")).statusCode).toBe(403);
    expect((await base(id, "https://news.example/", "other")).statusCode).toBe(404);
  });
  it("the 10-source limit does not stop a new file going into the ANI upload source", async () => {
    await up(ANI);
    for (let i = 0; i < 9; i++) await mkSource(A);
    expect((await up(ANI.replace("40 night", "43 night"))).statusCode).toBe(201);
  });
  it("the public address lets the image base URL be set", async () => {
    const app = await buildApp();
    await app.ready();
    const s = await mkSource(A, { kind: "ani" });
    const r = await app.inject({ method: "POST", url: `/v1/import/sources/${s.id}/image-base`, headers: as("ed"), payload: { image_base: "" } });
    expect(r.statusCode, r.body).toBe(200);
    await app.close();
  });
});

describe("syncing", () => {
  const sync = (id: string) => a.inject({ method: "POST", url: `/v1/import/sources/${id}/sync`, headers: as("ed") });
  it("6 fetches an hour per paper, counted in the database; the reset script starts the count again", async () => {
    const ids = [];
    for (let i = 0; i < 7; i++) ids.push((await mkSource(A)).id);
    for (const id of ids.slice(0, 6)) expect((await sync(id)).statusCode).toBe(202);
    const r = await sync(ids[6]!);
    expect(r.statusCode).toBe(429);
    expect(r.json().message).toMatch(/6 fetches .* after \d\d:\d\d UTC/);
    expect(h.jobs.filter((j) => j.type === "source.sync")).toHaveLength(6);
    // another paper has its own count
    const o = await mkSource(B);
    expect((await a.inject({ method: "POST", url: `/v1/import/sources/${o.id}/sync`, headers: as("other") })).statusCode).toBe(202);
    await db.auditLog.create({ data: { paper_id: A, action: "import_reset", at: new Date(Date.now() + 5) } });
    await new Promise((ok) => setTimeout(ok, 10));
    expect((await sync(ids[6]!)).statusCode).toBe(202);
  });
});

describe("run edition", () => {
  const go = (source_ids: string[], extra: object = {}) => a.inject({ method: "POST", url: "/v1/import/editions", headers: as("ed"), payload: { source_ids, ...extra } });
  it("makes a NEW draft edition from imported stories only and asks the planner for exactly those", async () => {
    const s = await mkSource(A), server = await mkSource(A, { origin: null });
    await mkArticle(A, s.id, 1); await mkArticle(A, s.id, 2); await mkArticle(A, server.id, 3);
    await db.edition.create({ data: { id: FROZEN_ED, paper_id: A, date: new Date("2026-12-03"), name: "Main", status: "planned", template_set: "broadsheet-en" } });
    await db.epEdition.create({ data: { id: FROZEN_EP, paper_id: A, edition_id: FROZEN_ED, date: new Date("2026-12-03"), status: "published" } });
    const r = await go([s.id]);
    expect(r.statusCode).toBe(202);
    const ed = db.edition.rows.find((e) => e.id === r.json().id)!;
    expect(ed).toMatchObject({ paper_id: A, origin: "import", status: "planning", template_set: "broadsheet-en" });
    expect(ed.id).not.toBe(FROZEN_ED);
    expect(r.json().date >= "2026-12-03").toBe(true);
    expect(h.jobs[0]).toMatchObject({ type: "edition.autoplan", payload: { edition_id: ed.id } });
    expect(h.jobs[0].payload.article_ids).toHaveLength(2);
    expect(db.edition.rows.find((e) => e.id === FROZEN_ED)!.status).toBe("planned");
    expect((await go([s.id])).json().id).not.toBe(ed.id);
  });
  it("one language per edition, Punjabi gets the Punjabi pages, and nothing before a sync", async () => {
    const s = await mkSource(A), pa = await mkSource(A, { kind: "cxml" }), none = await mkSource(A);
    await mkArticle(A, s.id, 1); await mkArticle(A, pa.id, 2, { script: "Guru", lang: "pa" });
    expect((await go([s.id, pa.id])).json().code).toBe("mixed_languages");
    expect((await go([none.id])).json().code).toBe("no_stories");
    const r = await go([pa.id]);
    expect(db.edition.rows.find((e) => e.id === r.json().id)!.template_set).toBe("broadsheet-pa");
    expect(h.jobs.at(-1).payload.pages).toBeUndefined();
  });
  it("chooses stories to fill a few pages and says which did not fit", () => {
    const c = (n: number, words: number) => ({ id: `a${n}`, headline: `h${n}`, words, images: 0, priority: 50, published_at: `2026-12-0${(n % 2) + 1}` });
    const pick = chooseStories([c(1, 5000), ...Array.from({ length: 30 }, (_, i) => c(i + 2, 500))]);
    expect(pick.pages).toBe(4);
    expect(pick.chosen.reduce((n, x) => n + x.words + 55, 0)).toBeLessThanOrEqual(4 * PAGE_UNITS);
    expect(pick.left.find((x) => x.id === "a1")!.reason).toBe("too long for a page");
    expect(pick.chosen.length + pick.left.length).toBe(31);
    expect(chooseStories([c(1, 40), c(2, 40)]).pages).toBe(1);
    // long stories do not crowd out every summary
    const mixed = chooseStories([...Array.from({ length: 15 }, (_, i) => c(i, 800)), ...Array.from({ length: 20 }, (_, i) => ({ ...c(100 + i, 40), priority: 40, brief: true }))]);
    expect(mixed.chosen.filter((x) => "brief" in x).length).toBeGreaterThanOrEqual(8);
    expect(mixed.chosen.filter((x) => !("brief" in x)).length).toBeGreaterThanOrEqual(3);
  });
});

describe("the public address (the real app)", () => {
  it("refuses every server-only change whatever the role, also when spelled oddly, and lets import through", async () => {
    const app = await buildApp();
    await app.ready();
    const id = (await mkSource(A, { origin: null })).id;
    const blocked: [string, string][] = [
      ["POST", "/v1/sources"], ["POST", "/v1/%73ources"], ["DELETE", `/v1/sources/${id}`], ["POST", `/v1/sources/${id}/sync`], ["POST", `/v1/sources/${id}/test`], ["POST", `/v1/sources/${id}/keys`], ["POST", "/v1/sources/wizard"],
      ["PATCH", `/v1/admin/sources/${id}`], ["POST", "/v1/jobs"], ["POST", "/v1/members"], ["PATCH", `/v1/admin/members/${id}`], ["DELETE", `/v1/admin/keys/${id}`],
      ["POST", "/v1/webhooks"], ["PATCH", "/v1/admin/paper"], ["PUT", "/v1/admin/ai"], ["POST", "/v1/ingest/articles"],
    ];
    for (const [method, url] of blocked) {
      const r = await app.inject({ method: method as "POST", url, headers: as("own"), payload: {} });
      expect(r.statusCode, `${method} ${url}`).toBe(403);
      expect(r.json().code).toBe("server_only");
    }
    expect(db.source.rows[0]!.deleted_at).toBeNull();
    expect((await app.inject({ url: "/v1/admin/sources", headers: as("ed") })).statusCode).toBe(200);
    expect((await app.inject({ url: "/v1/import", headers: as("ed") })).json().public_address).toBe(true);
    const mine = await mkSource(A);
    expect((await app.inject({ method: "DELETE", url: `/v1/import/sources/${mine.id}`, headers: as("ed") })).statusCode).toBe(200);
    // from the server itself (no public headers) the old routes work as before
    expect((await app.inject({ method: "DELETE", url: `/v1/sources/${id}`, headers: as("ed", {}) })).statusCode).toBe(200);
    await app.close();
  });
});

describe("the frozen edition", () => {
  it("is named by ops/frozen-edition.conf as shipped", () => {
    expect(frozenConf()).toEqual({ paper: "riverton-herald", edition: FROZEN_ED, epaper: FROZEN_EP });
  });
  it.each(["by the settings file", "by the frozen_at mark"])("refuses every change with a plain 409 (%s)", async (how) => {
    const app = await buildApp();
    await app.ready();
    const byFile = how === "by the settings file";
    const edId = byFile ? FROZEN_ED : randomUUID(), epId = byFile ? FROZEN_EP : randomUUID();
    const mark = byFile ? {} : { frozen_at: new Date() };
    await db.edition.create({ data: { id: edId, paper_id: A, date: new Date("2026-12-03"), name: "Main", status: "planned", template_set: "broadsheet-en", ...mark } });
    await db.epEdition.create({ data: { id: epId, paper_id: A, edition_id: edId, date: new Date("2026-12-03"), status: "published", version: 1, ...mark } });
    const pages = [];
    for (const no of [1, 2]) pages.push(await db.page.create({ data: { paper_id: A, edition_id: edId, no, template_id: "t", doc: { page: { no }, items: [] }, rev: 3, status: "draft", fit_rev: 0, locked_by: null, lock_expires_at: null } }));
    const art = "art_frozen";
    await db.article.create({ data: { id: art, paper_id: A, source_id: "s", priority: 50, section: "news", data: {} } });
    await db.pageArticle.create({ data: { page_id: pages[0]!.id, paper_id: A, article_id: art, article_rev: 1 } });
    const epPage = await db.epPage.create({ data: { id: randomUUID(), paper_id: A, ep_edition_id: epId, no: 1, version: 1, rolled_back: false, img_keys: {}, img_w: 1, img_h: 1 } });
    const snapshot = () => JSON.stringify([db.edition.rows, db.page.rows, db.epEdition.rows, db.epPage.rows, db.article.rows, db.export.rows]);
    const before = snapshot();
    const pg = pages[0]!.id;
    const calls: { method: "POST" | "PUT" | "PATCH" | "DELETE"; url: string; payload?: any; headers?: Record<string, string> }[] = [
      { method: "POST", url: `/v1/editions/${edId}/autoplan`, payload: {} },
      { method: "PUT", url: `/v1/pages/${pg}`, payload: { doc: {}, rev: 3 } },
      { method: "POST", url: `/v1/pages/${pg}/fit`, payload: {} },
      { method: "POST", url: `/v1/pages/${pg}/approve`, payload: {} },
      { method: "POST", url: `/v1/pages/${pg}/restore`, payload: { rev: 1 } },
      { method: "DELETE", url: `/v1/pages/${pg}` },
      { method: "POST", url: `/v1/admin/editions/${edId}/approve-all` },
      { method: "POST", url: `/v1/editions/${edId}/exports`, payload: { format: "pdf_screen" } },
      { method: "POST", url: "/v1/epaper/editions", payload: { edition_id: edId } },
      { method: "POST", url: `/v1/epaper/editions/${epId}/publish`, payload: { confirm_public: true } },
      { method: "POST", url: `/v1/epaper/editions/${epId}/rollback` },
      { method: "PUT", url: `/v1/epaper/editions/${epId}/pages/1`, payload: Buffer.from("%PDF-1.4 x"), headers: { "content-type": "application/octet-stream" } },
      { method: "PATCH", url: `/v1/epaper/pages/${epPage.id}/zones`, payload: { zones: [] } },
      { method: "PATCH", url: `/v1/articles/${art}`, payload: { priority: 1 } },
      { method: "PATCH", url: `/v1/admin/articles/${art}/hidden`, payload: { hidden: true } },
    ];
    for (const c of calls) {
      const r = await app.inject({ ...c, headers: { ...as("own", {}), ...(c.headers ?? {}) } });
      expect(r.statusCode, `${c.method} ${c.url}: ${r.body}`).toBe(409);
      expect(r.json().message).toMatch(/frozen/);
    }
    // the editor cannot take the pen: it shows the page read-only
    const lock = await app.inject({ method: "POST", url: `/v1/pages/${pg}/lock`, headers: as("own", {}) });
    expect(lock.statusCode).toBe(423);
    expect(lock.json().code).toBe("frozen");
    expect(snapshot()).toBe(before);
    expect(h.jobs).toHaveLength(0);
    // downloads that change nothing in it still work
    const dl = await app.inject({ method: "POST", url: `/v1/editions/${edId}/exports`, headers: as("own", {}), payload: { format: "pdf_screen", build_epaper: false } });
    expect(dl.statusCode).toBe(202);
    for (const format of ["pdf_press", "idml", "cxml"]) expect((await app.inject({ method: "POST", url: `/v1/editions/${edId}/exports`, headers: as("own", {}), payload: { format } })).statusCode, format).toBe(202);
    await app.close();
  });
});

describe("exports wait for the planner", () => {
  it("no PDF of a half-planned edition", async () => {
    const app = await buildApp();
    await app.ready();
    const ed = await db.edition.create({ data: { paper_id: A, date: new Date("2026-12-04"), name: "Import", origin: "import", status: "planning" } });
    await db.page.create({ data: { paper_id: A, edition_id: ed.id, no: 1 } });
    const r = await app.inject({ method: "POST", url: `/v1/editions/${ed.id}/exports`, headers: as("ed"), payload: { format: "pdf_screen" } });
    expect(r.json().code).toBe("still_planning");
    expect(h.jobs).toHaveLength(0);
    await app.close();
  });
});

describe("imported editions stay private until published", () => {
  it("preview needs a sign-in of the same paper; publishing needs the confirmation", async () => {
    const app = await buildApp();
    await app.ready();
    const ed = await db.edition.create({ data: { paper_id: A, date: new Date("2026-12-04"), name: "Import", origin: "import", status: "planned" } });
    const ep = await db.epEdition.create({ data: { id: randomUUID(), paper_id: A, edition_id: ed.id, date: new Date("2026-12-04"), status: "ready", version: 1 } });
    const pg = await db.epPage.create({ data: { id: randomUUID(), paper_id: A, ep_edition_id: ep.id, no: 1, version: 1, rolled_back: false, img_keys: { "800": "k" }, img_w: 800, img_h: 1200 } });
    const url = `/v1/epaper/editions/${ep.id}/preview`;
    expect((await app.inject({ url })).statusCode).toBe(401);
    expect((await app.inject({ url, headers: as("other") })).statusCode).toBe(404);
    expect((await app.inject({ url: `/v1/epaper/preview-pages/${pg.id}/image/800` })).statusCode).toBe(401);
    expect((await app.inject({ url: `/v1/epaper/preview-pages/${pg.id}/image/800`, headers: as("other") })).statusCode).toBe(404);
    expect((await app.inject({ url, headers: as("ed") })).json().pages[0].images[0].url).toBe(`/v1/epaper/preview-pages/${pg.id}/image/800`);
    expect((await app.inject({ url: `/v1/public/editions/${ep.id}/pages`, headers: PUBLIC })).statusCode).toBe(404);
    const no = await app.inject({ method: "POST", url: `/v1/epaper/editions/${ep.id}/publish`, headers: as("ed"), payload: {} });
    expect(no.statusCode).toBe(409);
    expect(no.json().code).toBe("confirm_needed");
    expect(db.epEdition.rows[0]!.status).toBe("ready");
    const yes = await app.inject({ method: "POST", url: `/v1/epaper/editions/${ep.id}/publish`, headers: as("ed"), payload: { confirm_public: true } });
    expect(yes.statusCode).toBe(200);
    expect(db.epEdition.rows[0]!.status).toBe("published");
    await app.close();
  });
});
