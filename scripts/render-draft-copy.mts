// Plans and renders a COPY of a draft (draft.json + files/<asset_id>.<ext>, exported outside the repo) with the code of this
// tree, and prints a table per page. Nothing is read from or written to a database; nothing of the copy goes into the repo.
//   pnpm -r build && node --experimental-strip-types scripts/render-draft-copy.mts <copy dir> <out dir> [--all-short <n pages>]
// --all-short plans every story of the copy that is under 60 words instead of the draft's own choice.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "../packages/layout/node_modules/playwright/index.mjs";
import { LayoutEngine, autoPlan, checkShortStories, formatEditionDate, isShortText, loadTemplateSet, storyWords } from "../packages/layout/dist/index.js";
import { exportScreenPdf } from "../packages/export/dist/index.js";

const [copy, out, ...rest] = process.argv.slice(2);
if (!copy || !out) throw new Error("usage: render-draft-copy.mts <copy dir> <out dir> [--all-short <pages>]");
const root = resolve(import.meta.dirname, "..");
const d = JSON.parse(readFileSync(join(copy, "draft.json"), "utf8"));
const files = readdirSync(join(copy, "files"));
const assets = new Map<string, any>(d.assets.map((a: any) => [a.asset_id, a]));
const uri = (id: string): string | null => {
  const f = files.find((x) => x.startsWith(id + "."));
  if (!f) return null;
  const ext = f.split(".").pop()!;
  return `data:image/${ext === "jpg" ? "jpeg" : ext};base64,${readFileSync(join(copy, "files", f)).toString("base64")}`;
};
const all = d.articles.map((a: any) => a.data ?? a);
const allShort = rest[0] === "--all-short";
const ids: string[] = allShort ? all.filter((a: any) => isShortText(a.body.map((b: any) => b.text))).map((a: any) => a.id) : d.edition.import_meta.article_ids;
const articles = all.filter((a: any) => ids.includes(a.id)).map((a: any) => ({ ...a, images: a.images.filter((i: any) => uri(i.asset_id)).map((i: any) => ({ ...i, src: uri(i.asset_id)! })) }));
const templates = loadTemplateSet(join(root, "templates", d.edition.template_set));
const pages = allShort ? Number(rest[1] ?? 4) : d.edition.import_meta.pages;
const date = formatEditionDate(new Date(d.edition.date + "T00:00:00Z"), templates[0]!) ?? new Date(d.edition.date + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).toUpperCase();

const engine = await LayoutEngine.launch();
const browser = await chromium.launch();
const plan = await autoPlan(engine, articles, templates, { pages, masthead: d.paper.name, edition: d.edition.name, date });
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const pdf = await exportScreenPdf({ paper: d.paper.slug, date: d.edition.date, pages: plan.pages.map((p) => ({ doc: p.doc, template: p.template })), articles, browser, outDir: out });
copyFileSync(join(out, pdf.edition.name), join(out, "draft.pdf"));
rmSync(join(out, pdf.edition.name));
execFileSync("pdftoppm", ["-r", "80", "-png", join(out, "draft.pdf"), join(out, "p")]);
writeFileSync(join(out, "pages.json"), JSON.stringify(plan.pages.map((p) => p.doc), null, 1));

console.log(`asked for ${pages} pages, planned ${plan.pages.length}, ${articles.length} stories (${articles.filter((a: any) => isShortText(a.body.map((b: any) => b.text))).length} under 60 words), unplaced ${plan.unplaced.length}, ${plan.elapsed_ms} ms, ${plan.evaluations} renders`);
for (const r of plan.unplaced_reasons ?? []) console.log("  unplaced:", r.reason);
const rows: string[] = ["page | layout | fill % | holes % | body px | section / bar | stories | briefs (groups) | boxes | head px x lines (lead; seconds; briefs) | shortest short-story line (words) | widest gap (em) short / all"];
const photos: string[] = [];
for (const p of plan.pages) {
  await engine.load(p.doc, p.template, articles);
  const st = await engine.storyLines();
  const c = checkShortStories(st);
  const boxes = new Set(st.filter((s) => s.boxed).map((s) => s.group)).size;
  const briefs = st.filter((s) => s.rank === "brief");
  const heads = (rank: string) => st.filter((s) => s.rank === rank).map((s) => `${Math.round(s.headPx)}x${s.headLines}`).join(" ") || "-";
  const widestAll = Math.max(0, ...st.flatMap((s) => s.lines.map((l) => l.maxGapEm)));
  rows.push([p.doc.page.no, p.doc.page.layout, p.fit.fill_pct, p.fit.hole_pct, p.fit.body_px, p.doc.page.no === 1 ? p.doc.furniture!.strip.filter(Boolean).join(" / ") : p.doc.furniture!.strip[0],
    st.length, `${briefs.length} (${new Set(briefs.map((s) => s.group)).size})`, boxes, `${heads("lead")}; ${heads("second")}; ${heads("brief")}`, c.fewestWords ?? "-", `${c.widestGapEm} / ${widestAll.toFixed(2)}`].join(" | "));
  for (const pr of c.problems) console.log(`  p${p.doc.page.no} PROBLEM ${pr}`);
  const snap = (await engine.snapshot("ed_COPY0001", [{ doc: p.doc, template: p.template }], articles)).pages[0]!;
  for (const f of snap.frames.filter((x) => x.role === "image")) {
    const a = assets.get(f.asset_id!);
    // the picture is cropped to cover its box, so the print resolution is set by the tighter of the two sides
    const ppi = Math.round(Math.min((a.w * f.crop![2]) / (f.w / 25.4), (a.h * f.crop![3]) / (f.h / 25.4)));
    photos.push(`p${p.doc.page.no} ${f.item} ${st.find((s) => s.item === f.item)?.rank} ${a.w}x${a.h} px at ${Math.round(f.w)}x${Math.round(f.h)} mm = ${ppi} ppi${ppi < 150 ? "  BELOW 150" : ""}`);
  }
  console.log(`  p${p.doc.page.no} stories: ${st.map((s) => `${s.item}:${s.rank}:${storyWords(p.doc.items.find((i) => i.id === s.item)!.text!.body)}w:${s.cols}col`).join(" ")}`);
}
console.log(rows.join("\n"));
console.log("photos:\n" + photos.join("\n"));
await browser.close();
await engine.close();
