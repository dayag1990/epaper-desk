/**
 * Print PDF check on one edition, for whoever deploys: `node dist/print-check.js <edition-id> <out-folder> [page]`.
 * Reads the database and the files only. Makes the print PDF and the screen PDF and checks:
 * preflight on every page; print pages look like the screen pages (brightness, colour shift allowed); every word sits
 * at the same place; and the edition's rows are the same before and after. Exit code 1 = something failed.
 */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { exportPressPdf, exportScreenPdf, findIcc, visualDiff, wordPositions, samePlaces, hiddenWords } from "@epaper/export";
import { prisma } from "./db.js";
import { editionForRender, printProfileFor } from "./jobs/export.js";
import { day } from "./ctx.js";

const [editionId, out, only] = process.argv.slice(2);
if (!editionId || !out) { console.error("usage: node dist/print-check.js <edition-id> <out-folder> [page]"); process.exit(2); }

async function fingerprint(id: string) {
  const ed = await prisma.edition.findUniqueOrThrow({ where: { id } });
  const pages = await prisma.page.findMany({ where: { edition_id: id, deleted_at: null }, orderBy: { no: "asc" } });
  const ep = await prisma.epEdition.findMany({ where: { edition_id: id }, orderBy: { created_at: "asc" } });
  return createHash("sha256").update(JSON.stringify([ed, pages, ep])).digest("hex");
}

const before = await fingerprint(editionId);
const edRow = await prisma.edition.findUniqueOrThrow({ where: { id: editionId } });
const r = await editionForRender(edRow.paper_id, editionId, "original");
const pages = only ? r.pages.filter((p) => p.doc.page.no === Number(only)) : r.pages;
const opts = { paper: r.paper.slug, date: day(r.ed.date), pages, articles: r.articles };
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const lines: string[] = [];
let ok = true;
const say = (pass: boolean, text: string) => { ok &&= pass; lines.push(`${pass ? "PASS" : "FAIL"}  ${text}`); console.log(lines.at(-1)); };
try {
  const print = await exportPressPdf({ ...opts, browser, profile: printProfileFor(r.paper), outDir: out });
  say(print.pass, `preflight (${print.preflight.profile.standard}, ${print.preflight.profile.icc.name}), ${pages.length} pages, made in ${(print.elapsed_ms / 1000).toFixed(1)} s`);
  for (const p of print.preflight.pages) {
    say(p.pass, `page ${p.page}: max ink ${p.max_ink_pct}%, lowest photo ${p.min_ppi ?? "none"} ppi, fonts ${[...new Set(p.fonts.map((f) => f.name.replace(/^[A-Z]{6}\+/, "")))].join(", ")}`);
    for (const x of p.rules.filter((x) => !x.pass)) lines.push(`      ${x.label}: ${x.detail}`);
  }
  const screen = await exportScreenPdf({ ...opts, browser });
  const screenFile = join(out, screen.edition.name.replace(/_[0-9a-f]{10}\.pdf$/, "_screen.pdf"));
  await writeFile(screenFile, screen.edition.bytes);
  const printFile = join(out, print.edition.name);
  const work = await mkdtemp(join(tmpdir(), "pc-"));
  try {
    for (const [i, p] of pages.entries()) {
      const d = await visualDiff(screenFile, printFile, i + 1, join(out, `diff_P${String(p.doc.page.no).padStart(2, "0")}.png`), work, findIcc(printProfileFor(r.paper)).path);
      say(d.pass, `page ${p.doc.page.no} looks like the screen page: mean brightness difference ${d.mean}/255, ${d.far_pct}% of 3 mm blocks differ by more than ${d.limit}`);
      const a = await wordPositions(screenFile, i + 1), b = await wordPositions(printFile, i + 1);
      const s = samePlaces(a, b);
      const hidden = await hiddenWords(screenFile, printFile, i + 1, a, work, findIcc(printProfileFor(r.paper)).path);
      say(hidden.length === 0, `page ${p.doc.page.no} every word can be seen on the printed page${hidden.length ? `: ${hidden.length} cannot (${hidden.slice(0, 5).join(" ")})` : ""}`);
      say(s.moved === 0 && a.length === b.length, `page ${p.doc.page.no} text: ${a.length} words in the screen PDF, ${b.length} in the print PDF, ${s.moved} not at the same place (selectable text, same line breaks)`);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  say((await fingerprint(editionId)) === before, "the edition, its pages and its reader copies are unchanged");
  lines.push(`files: ${(await readdir(out)).sort().join(", ")}`);
  await writeFile(join(out, "print-check.txt"), lines.join("\n") + "\n");
} finally {
  await browser.close();
  await prisma.$disconnect();
}
console.log(ok ? "print check: all passed" : "print check: FAILED");
process.exit(ok ? 0 : 1);
