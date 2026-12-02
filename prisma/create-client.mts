// One client login: role "editor" on ONE paper, with a temporary password that must be changed at first sign-in.
// The temporary password is made here and written once to stdout. Run it through scripts/create-client.sh.
import { randomInt } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";

function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const pw = encodeURIComponent(process.env.POSTGRES_PASSWORD ?? "");
  return `postgresql://${process.env.POSTGRES_USER ?? "epaper"}:${pw}@${process.env.PGHOST ?? "postgres"}:5432/${process.env.POSTGRES_DB ?? "epaper"}`;
}
const fail = (m: string): never => { console.error(m); process.exit(1); };
const email = (process.env.CLIENT_EMAIL ?? "").trim().toLowerCase();
const slug = (process.env.CLIENT_PAPER ?? "").trim();
const name = (process.env.CLIENT_NAME ?? "Client").trim() || "Client";
if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) fail("That email address does not look right.");

const prisma = new PrismaClient({ datasourceUrl: databaseUrl() });
const paper = await prisma.paper.findFirst({ where: { slug, deleted_at: null } });
if (!paper) fail(`There is no paper called "${slug}". Nothing was changed.`);
const existing = await prisma.user.findUnique({ where: { email } });
if (existing) {
  const other = await prisma.membership.count({ where: { user_id: existing.id, deleted_at: null, paper_id: { not: paper!.id } } });
  if (other) fail("That email already belongs to someone who works on another paper. Use a different email. Nothing was changed.");
}
const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const temp = Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => abc[randomInt(abc.length)]).join("")).join("-");
const data = { name, pw_hash: await argon2.hash(temp, { type: argon2.argon2id }), must_change_password: true, deleted_at: null };
const user = existing ? await prisma.user.update({ where: { id: existing.id }, data }) : await prisma.user.create({ data: { email, ...data } });
await prisma.session.updateMany({ where: { user_id: user.id, revoked_at: null }, data: { revoked_at: new Date() } });
await prisma.membership.upsert({
  where: { user_id_paper_id: { user_id: user.id, paper_id: paper!.id } },
  create: { user_id: user.id, paper_id: paper!.id, role: "editor" },
  update: { role: "editor", deleted_at: null },
});
await prisma.auditLog.create({ data: { paper_id: paper!.id, action: "client.create", entity: "user", entity_id: user.id } });
console.log(`\nClient login ready (paper: ${paper!.slug}, role: editor)\n  Address:             https://app.formedesk.com\n  Email:               ${email}\n  Temporary password:  ${temp}\nIt must be changed at the first sign-in. It is not stored anywhere and will not be shown again.\n`);
await prisma.$disconnect();
