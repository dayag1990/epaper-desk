// A short-story plan can come out with fewer pages than the edition had: the pages past its end are set aside, not left behind.
import { describe, expect, it, vi } from "vitest";
import { makeFake, type Fake } from "../../api/test/fake-prisma.js";

const h = vi.hoisted(() => ({ db: undefined as any }));
vi.hoisted(() => { process.env.FILES_ROOT = require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "short-wrk-")); });
vi.mock("../src/db.js", () => ({ prisma: new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : h.db[k as string]) }) }));

import { setBoss } from "../src/ctx.js";
import { editionAutoplan } from "../src/jobs/layout.js";
import { shortStories } from "../../../packages/layout/test/short-fixture.js";

const P = "aaaaaaaa-0000-4000-8000-000000000001";
const ED = "bbbbbbbb-0000-4000-8000-000000000002";

describe("re-planning an edition of short stories", () => {
  it("prints the edition's name and real page count, and sets aside the pages past the new end (approved ones stay)", async () => {
    const db: Fake = makeFake(); h.db = db;
    setBoss({ send: async () => "j" } as never);
    (db.paper as any).findUniqueOrThrow = db.paper.findUnique;
    await db.paper.create({ data: { id: P, name: "Verdan Courier", slug: "verdan" } });
    await db.edition.create({ data: { id: ED, paper_id: P, date: new Date("2026-12-02"), name: "City edition", status: "planning", template_set: "broadsheet-en", rev: 1 } });
    // pictures are left off: this test is about pages, and nothing may be fetched
    const arts = shortStories(12).map((a) => ({ ...a, paper_id: `pap_${P}`, images: [] }));
    for (const a of arts) await db.article.create({ data: { id: a.id, paper_id: P, published_at: new Date(a.published_at), data: a } });
    for (const [no, status] of [[3, "draft"], [4, "approved"]] as const) await db.page.create({ data: { paper_id: P, edition_id: ED, no, rev: 1, status, doc: {} } });
    await editionAutoplan({ type: "edition.autoplan", paper_id: P, payload: { edition_id: ED, article_ids: arts.map((a) => a.id), pages: 4 }, idempotency_key: "k" });
    const live = db.page.rows.filter((p) => !p.deleted_at);
    const planned = live.filter((p) => p.status !== "approved");
    expect(planned.length).toBe((db.edition.rows[0]!.plan as { pages: number }).pages);
    expect(planned.length).toBeLessThan(3);
    expect(planned[0]!.doc.furniture.strip).toEqual(["CITY EDITION", expect.stringContaining("2026"), `${planned.length} ${planned.length === 1 ? "PAGE" : "PAGES"}`]);
    expect(db.page.rows.find((p) => p.status === "approved")!.no).toBe(4);
    const gone = db.page.rows.find((p) => p.deleted_at)!;
    expect(gone.no).toBeLessThan(0);
  }, 200000);
});
