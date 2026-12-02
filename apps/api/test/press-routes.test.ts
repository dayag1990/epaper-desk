import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { makeFake, type Fake } from "./fake-prisma.js";

const h = vi.hoisted(() => ({ db: undefined as any, jobs: [] as any[] }));
vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: (_t, k) => h.db[k as string] }) }));
vi.mock("../src/lib/enqueue.js", () => ({ enqueue: async (type: string, paper: string, payload: any) => (h.jobs.push({ type, paper, payload }), { id: "j1", queue: "export" }), emitWebhook: async () => {} }));

import { adminRoutes } from "../src/routes/admin-index.js";
import { exportRoutes } from "../src/routes/exports.js";
import { hashToken } from "../src/auth.js";
import { ApiError } from "../src/errors.js";

let db: Fake;
const paper = "aaaaaaaa-0000-4000-8000-000000000001";
const as = (n: string) => ({ cookie: `epaper_session=tok-${n}` });
const files: Record<string, Buffer> = { "k/print.pdf": Buffer.from("whole"), "k/pages.zip": Buffer.from("zip"), "k/report.pdf": Buffer.from("report") };

async function user(n: string, role: string) {
  const id = randomUUID();
  await db.user.create({ data: { id, email: `${n}@x.test`, name: n, pw_hash: "x" } });
  await db.membership.create({ data: { user_id: id, paper_id: paper, role } });
  await db.session.create({ data: { token_hash: hashToken(`tok-${n}`), user_id: id, paper_id: paper, expires_at: new Date(Date.now() + 1e7), revoked_at: null } });
}
async function app() {
  const a = Fastify();
  a.setValidatorCompiler(validatorCompiler);
  a.setSerializerCompiler(serializerCompiler);
  await a.register(cookie);
  a.setErrorHandler((err: any, _q, reply) => (err instanceof ApiError ? reply.status(err.status).send({ code: err.code, message: err.message }) : reply.status(err.statusCode ?? 500).send({ message: String(err.message) })));
  await a.register(async (s) => {
    const t = s.withTypeProvider<ZodTypeProvider>() as any;
    adminRoutes(t);
    exportRoutes(t, { get: async (k: string) => files[k]!, put: async () => {}, exists: async () => true, check: async () => {} } as any);
  });
  await a.ready();
  return a;
}

let a: Awaited<ReturnType<typeof app>>;
const ed = "eeeeeeee-0000-4000-8000-000000000001";
beforeEach(async () => {
  db = makeFake(); h.db = db; h.jobs = [];
  await db.paper.create({ data: { id: paper, slug: "a", name: "A" } });
  await db.edition.create({ data: { id: ed, paper_id: paper, date: new Date("2026-12-03"), name: "", status: "published" } });
  await db.page.create({ data: { paper_id: paper, edition_id: ed, no: 1, status: "approved", fit_pct: 90, updated_at: new Date(Date.now() - 60_000) } });
  await user("ed", "editor");
  await user("view", "viewer");
  a = await app();
});

const start = (who: string) => a.inject({ method: "POST", url: `/v1/editions/${ed}/exports`, headers: as(who), payload: { format: "pdf_press" } });

describe("print PDF export", () => {
  it("an editor can start it, twice makes one, a viewer cannot", async () => {
    const r = await start("ed");
    expect(r.statusCode).toBe(202);
    const again = await start("ed");
    expect(again.json().id).toBe(r.json().id);
    expect(h.jobs.filter((j) => j.type === "export.run")).toHaveLength(1);
    expect((await start("view")).statusCode).toBe(403);
  });

  it("shows progress, then the three files; press-ready only when the preflight passed; stale after a page save", async () => {
    const id = (await start("ed")).json().id;
    await db.export.update({ where: { id }, data: { status: "running", log: [{ msg: "started" }, { msg: "Checking every page (preflight)", pct: 61 }] } });
    const view = async () => (await a.inject({ url: `/v1/admin/editions/${ed}/overview`, headers: as("view") })).json().exports[0];
    expect((await view()).press).toMatchObject({ pass: false, progress: 61, message: "Checking every page (preflight)", zip_url: null });
    expect((await a.inject({ url: `/v1/exports/${id}/download?part=report`, headers: as("view") })).statusCode).toBe(404);
    const press = { pass: false, max_ink_pct: 245, min_ppi: 200, zip_key: "k/pages.zip", zip_name: "a_2026-12-03_print_pages.zip", report_key: "k/report.pdf", report_name: "a_2026-12-03_preflight.pdf", failed: ["Page 1, ink"] };
    await db.export.update({ where: { id }, data: { status: "done", file_key: "k/print.pdf", file_name: "a_2026-12-03_print.pdf", log: [{ msg: "done", press }] } });
    expect((await view()).press).toMatchObject({ pass: false, progress: 100, stale: false, failed: ["Page 1, ink"] });
    await db.export.update({ where: { id }, data: { log: [{ msg: "done", press: { ...press, pass: true } }] } });
    expect((await view()).press.pass).toBe(true);
    const whole = await a.inject({ url: `/v1/exports/${id}/download`, headers: as("view") });
    expect(whole.body).toBe("whole");
    const zip = await a.inject({ url: `/v1/exports/${id}/download?part=pages`, headers: as("view") });
    expect([zip.body, zip.headers["content-disposition"]]).toEqual(["zip", 'attachment; filename="a_2026-12-03_print_pages.zip"']);
    expect((await a.inject({ url: `/v1/exports/${id}/download?part=report`, headers: as("view") })).body).toBe("report");
    db.page.rows[0]!.updated_at = new Date(Date.now() + 60_000);
    expect((await view()).press.stale).toBe(true);
  });
});
