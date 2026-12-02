// Gives every account whose email ends in LOCK_DOMAIN a new random password that is thrown away, and signs it out everywhere.
// Nothing is deleted. A person gets back in only through scripts/create-admin.sh (they type their own password).
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
const url = process.env.DATABASE_URL ?? `postgresql://${process.env.POSTGRES_USER ?? "epaper"}:${encodeURIComponent(process.env.POSTGRES_PASSWORD ?? "")}@${process.env.PGHOST ?? "postgres"}:5432/${process.env.POSTGRES_DB ?? "epaper"}`;
const prisma = new PrismaClient({ datasourceUrl: url });
const domain = process.env.LOCK_DOMAIN ?? "@riverton.example";
for (const u of await prisma.user.findMany({ where: { email: { endsWith: domain } } })) {
  await prisma.user.update({ where: { id: u.id }, data: { pw_hash: await argon2.hash(randomBytes(48).toString("base64url"), { type: argon2.argon2id }) } });
  const s = await prisma.session.updateMany({ where: { user_id: u.id, revoked_at: null }, data: { revoked_at: new Date() } });
  console.log(`locked ${u.email} (signed out of ${s.count} sessions)`);
}
await prisma.$disconnect();
