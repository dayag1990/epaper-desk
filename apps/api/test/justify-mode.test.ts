// A paper's own justification choice reaches the editor with the edition's templates, and only where the set justifies at all.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";
import { makeFake, type Fake } from "./fake-prisma.js";

const h = vi.hoisted(() => ({ db: undefined as any }));
vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: (_t, k) => h.db[k as string] }) }));
vi.mock("../src/lib/enqueue.js", () => ({ enqueue: async () => ({ id: "j1", queue: "q" }), emitWebhook: async () => {} }));

import { editionRoutes } from "../src/routes/editions.js";
import { hashToken } from "../src/auth.js";
import { templateSets } from "../src/lib/templates.js";

let db: Fake;
const P = "aaaaaaaa-0000-4000-8000-000000000001";
async function get(set: string, justify_mode: string | null) {
  db = makeFake(); h.db = db;
  const id = randomUUID();
  await db.paper.create({ data: { id: P, slug: "a", name: "Paper", lang: "ta", script: "Taml", justify_mode } });
  await db.user.create({ data: { id, email: "e@x.test", name: "e", pw_hash: "x" } });
  await db.membership.create({ data: { user_id: id, paper_id: P, role: "editor" } });
  await db.session.create({ data: { token_hash: hashToken("tok"), user_id: id, paper_id: P, expires_at: new Date(Date.now() + 1e7), revoked_at: null } });
  const ed = await db.edition.create({ data: { paper_id: P, date: new Date("2026-11-24"), name: "", template_set: set, status: "draft" } });
  const a = Fastify();
  a.setValidatorCompiler(validatorCompiler); a.setSerializerCompiler(serializerCompiler);
  await a.register(cookie);
  await a.register(async (s) => editionRoutes(s.withTypeProvider<ZodTypeProvider>() as any));
  const r = await a.inject({ url: `/v1/editions/${ed.id}`, headers: { cookie: "epaper_session=tok" } });
  expect(r.statusCode).toBe(200);
  return r.json().templates as { body: { justify_mode?: string } }[];
}

describe("justify_mode per paper", () => {
  beforeEach(() => { delete process.env.TEMPLATES_DIR; });
  it("the three Tamil profiles can be chosen like the other sets", () => {
    expect(templateSets()).toEqual(expect.arrayContaining(["broadsheet-ta", "ta-broadsheet-standard", "ta-broadsheet-oblique-letterspaced", "ta-broadsheet-ruled"]));
  });
  it("no choice: the template's own mode; a choice replaces it", async () => {
    expect((await get("ta-broadsheet-standard", null)).map((t) => t.body.justify_mode)).toEqual(["word", "word", "word"]);
    expect((await get("ta-broadsheet-standard", "inter-character")).map((t) => t.body.justify_mode)).toEqual(["inter-character", "inter-character", "inter-character"]);
    expect((await get("ta-broadsheet-oblique-letterspaced", "word")).map((t) => t.body.justify_mode)).toEqual(["word", "word", "word"]);
  });
  it("a set that does not justify is never touched by the paper's choice", async () => {
    for (const t of await get("broadsheet-ta", "inter-character")) expect(t.body.justify_mode).toBeUndefined();
  });
});
