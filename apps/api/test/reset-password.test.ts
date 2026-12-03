import { describe, expect, it } from "vitest";
import { resetPassword, temporaryPassword } from "../../../prisma/reset-password.mts";

function fake(user: any, memberships: any[]) {
  const writes: Array<[string, any]> = [];
  return {
    writes,
    user: { findUnique: async ({ where }: any) => (user && where.email === user.email ? user : null), update: async (a: any) => { writes.push(["user.update", a]); } },
    membership: { findMany: async () => memberships },
    paper: { findMany: async () => [{ id: "p1", slug: "riverton-herald" }] },
    auditLog: { create: async (a: any) => { writes.push(["audit", a]); } },
  };
}
const hash = async (p: string) => `hashed:${p.length}`;

describe("reset-password", () => {
  it("changes only the password hash and the must-change flag, plus one audit line", async () => {
    const db = fake({ id: "u1", email: "d@x.test", deleted_at: null }, [{ user_id: "u1", paper_id: "p1", role: "editor" }]);
    const r = await resetPassword(db, " D@x.test ", hash);
    expect(db.writes.map((w) => w[0])).toEqual(["user.update", "audit"]);
    expect(Object.keys(db.writes[0]![1].data).sort()).toEqual(["must_change_password", "pw_hash"]);
    expect(db.writes[0]![1].data.must_change_password).toBe(true);
    expect(JSON.stringify(db.writes)).not.toContain(r.temp);
    expect(r.works).toBe("riverton-herald (editor)");
  });
  it("refuses an unknown, a removed and a paperless account without writing", async () => {
    for (const db of [fake(null, []), fake({ id: "u1", email: "d@x.test", deleted_at: new Date() }, []), fake({ id: "u1", email: "d@x.test", deleted_at: null }, [])]) {
      await expect(resetPassword(db, "d@x.test", hash)).rejects.toThrow(/Nothing was changed/);
      expect(db.writes).toEqual([]);
    }
  });
  it("makes long passwords that differ each time", () => {
    const a = temporaryPassword();
    expect(a).toMatch(/^[a-zA-Z2-9]{5}(-[a-zA-Z2-9]{5}){3}$/);
    expect(temporaryPassword()).not.toBe(a);
  });
});
