// Gives ONE existing account a new temporary password that must be changed at the next sign-in. It changes nothing else:
// not the name, not the role, not which paper the person works on. The temporary password is made here and written once
// to stdout. Run it through scripts/reset-password.sh, in your own terminal.
import { randomInt } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";

export function temporaryPassword(): string {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // nothing that can be misread
  return Array.from({ length: 4 }, () => Array.from({ length: 5 }, () => abc[randomInt(abc.length)]).join("")).join("-");
}

export async function resetPassword(prisma: any, rawEmail: string, hash: (p: string) => Promise<string>) {
  const email = rawEmail.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That email address does not look right. Nothing was changed.");
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.deleted_at) throw new Error(`There is no active account for ${email}. Nothing was changed.`);
  const memberships = await prisma.membership.findMany({ where: { user_id: user.id, deleted_at: null } });
  if (!memberships.length) throw new Error(`${email} does not work on any paper, so a password would open nothing. Nothing was changed.`);
  const papers = await prisma.paper.findMany({ where: { id: { in: memberships.map((m: any) => m.paper_id) }, deleted_at: null } });
  const temp = temporaryPassword();
  await prisma.user.update({ where: { id: user.id }, data: { pw_hash: await hash(temp), must_change_password: true } });
  for (const m of memberships) await prisma.auditLog.create({ data: { paper_id: m.paper_id, action: "password.reset", entity: "user", entity_id: user.id } });
  const works = memberships.map((m: any) => `${papers.find((p: any) => p.id === m.paper_id)?.slug ?? "?"} (${m.role})`).join(", ");
  return { email, temp, works };
}

if (process.env.RESET_EMAIL) {
  const url = process.env.DATABASE_URL ?? `postgresql://${process.env.POSTGRES_USER ?? "epaper"}:${encodeURIComponent(process.env.POSTGRES_PASSWORD ?? "")}@${process.env.PGHOST ?? "postgres"}:5432/${process.env.POSTGRES_DB ?? "epaper"}`;
  const prisma = new PrismaClient({ datasourceUrl: url });
  try {
    const r = await resetPassword(prisma, process.env.RESET_EMAIL, (p) => argon2.hash(p, { type: argon2.argon2id }));
    console.log(`\nPassword reset (nothing else changed)\n  Email:               ${r.email}\n  Works on:            ${r.works}\n  Address:             https://app.formedesk.com\n  Temporary password:  ${r.temp}\nIt must be changed at the next sign-in. It is not stored anywhere and will not be shown again.\n`);
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
