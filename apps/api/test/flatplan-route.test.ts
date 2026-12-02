import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { makeFake } from "./fake-prisma.js";

const h = vi.hoisted(() => ({ db: undefined as any }));
vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: (_t, k) => h.db[k as string] }) }));
vi.mock("../src/lib/enqueue.js", () => ({ enqueue: async () => ({ id: "j" }), emitWebhook: async () => {} }));

import { adminRoutes } from "../src/routes/admin-index.js";
import { hashToken } from "../src/auth.js";
import { ApiError } from "../src/errors.js";

const mine = "aaaaaaaa-0000-4000-8000-000000000001", other = "bbbbbbbb-0000-4000-8000-000000000002";
const ed = "eeeeeeee-0000-4000-8000-000000000001", theirs = "eeeeeeee-0000-4000-8000-000000000002";

describe("GET /v1/admin/editions/:id/flatplan", () => {
  it("is for signed-in people of the edition's own paper only", async () => {
    const db = makeFake(); h.db = db;
    for (const [id, paper_id] of [[ed, mine], [theirs, other]] as const) await db.edition.create({ data: { id, paper_id, date: new Date("2026-12-03"), name: "", status: "planned" } });
    await db.page.create({ data: { paper_id: mine, edition_id: ed, no: 1, status: "draft", fit_pct: 90, rev: 1, doc: { items: [] }, updated_at: new Date() } });
    const id = randomUUID();
    await db.user.create({ data: { id, email: "v@x.test", name: "v", pw_hash: "x" } });
    await db.membership.create({ data: { user_id: id, paper_id: mine, role: "viewer" } });
    await db.session.create({ data: { token_hash: hashToken("tok"), user_id: id, paper_id: mine, expires_at: new Date(Date.now() + 1e7), revoked_at: null } });
    const a = Fastify();
    a.setValidatorCompiler(validatorCompiler);
    a.setSerializerCompiler(serializerCompiler);
    await a.register(cookie);
    a.setErrorHandler((err: any, _q, reply) => reply.status(err instanceof ApiError ? err.status : err.statusCode ?? 500).send({ message: String(err.message) }));
    await a.register(async (s) => adminRoutes(s.withTypeProvider<ZodTypeProvider>() as any));
    await a.ready();
    const get = (e: string, signed = true) => a.inject({ url: `/v1/admin/editions/${e}/flatplan`, headers: signed ? { cookie: "epaper_session=tok" } : {} });
    const ok = await get(ed);
    expect([ok.statusCode, ok.json().pages.length, ok.json().pages[0].section]).toEqual([200, 1, "Front"]);
    expect((await get(theirs)).statusCode).toBe(404);
    expect((await get(ed, false)).statusCode).toBe(401);
  });
});
