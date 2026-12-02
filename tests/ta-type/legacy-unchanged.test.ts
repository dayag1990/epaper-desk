// The existing template sets must not change when new typography features are added: broadsheet-ta (the paper the client sees),
// broadsheet-en and broadsheet-pa. The golden file was written with the code of `main` BEFORE the Tamil break rule, the
// justification modes, the headline fit and the new profiles. It holds the planned page documents and, for every page, hashes of
// the HTML and CSS (print and editor mode), of every line as Chromium broke it, and of the fill / body size.
// Rewrite it only when a change to these sets is intended:  UPDATE_GOLDEN=1 npx vitest run -c vitest.stack.config.ts tests/ta-type/legacy-unchanged.test.ts
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium } from "playwright";
import type { Article, PageDoc } from "@epaper/core";
import { LayoutEngine, autoPlan, loadTemplateSet, renderPage, type Template } from "../../packages/layout/dist/index.js";
import { englishArticles, punjabiArticles } from "../../packages/layout/test/helpers.js";
import { ROOT, ingestTamil, planTamil, proofDocs, withPlaceholder } from "./lib/tamil.js";

const FILE = join(ROOT, "tests/ta-type/golden/legacy.json");
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 24);
const SETS = ["broadsheet-ta", "broadsheet-en", "broadsheet-pa", "tabloid-en", "prototype-pa"];
const set = (s: string): Template[] => loadTemplateSet(join(ROOT, "templates", s));

interface PageGold { set: string; doc: PageDoc; html: string; editable: string; css: string; lines: number; linesHash: string; fill: number; px: number }
interface Gold { css: Record<string, string>; pages: PageGold[] }

let eng: LayoutEngine, arts: Record<string, Article[]>, now: Gold, gold: Gold;
const PH = "data:image/svg+xml;base64," + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="1600"><rect width="2400" height="1600" fill="#8a8a8a"/></svg>').toString("base64");
/** Ingest gives random article ids; the golden needs the same ids every run. */
const stable = (a: Article[], tag: string): Article[] => a.map((x, i) => ({ ...x, id: `art_gold${tag}${String(i).padStart(3, "0")}` as Article["id"] }));
const placeholders = (a: Article[]) => a.map((x) => ({ ...x, images: x.images.map((i) => ({ ...i, src: PH })) }));

async function planned(): Promise<{ set: string; doc: PageDoc; template: Template }[]> {
  const out: { set: string; doc: PageDoc; template: Template }[] = [];
  const ta = arts["broadsheet-ta"]!;
  const plain = await planTamil(eng, ta);
  const leads = new Set(plain.pages.map((p) => p.articles[0]!));
  const photo = await planTamil(eng, withPlaceholder(ta, leads));
  for (const r of [plain, photo]) for (const p of r.pages) out.push({ set: "broadsheet-ta", doc: p.fit.doc, template: p.template });
  for (const p of proofDocs(ta, set("broadsheet-ta"))) out.push({ set: "broadsheet-ta", ...p });
  for (const s of ["broadsheet-en", "broadsheet-pa"]) {
    const r = await autoPlan(eng, arts[s]!, set(s), {});
    for (const p of r.pages) out.push({ set: s, doc: p.fit.doc, template: p.template });
  }
  return out;
}
async function measure(s: string, doc: PageDoc): Promise<PageGold> {
  const t = set(s).find((x) => x.id === doc.page.template)!;
  const a = s === "broadsheet-ta" && doc.items.some((i) => i.image) ? withPlaceholder(arts[s]!, new Set(doc.items.filter((i) => i.image).map((i) => i.article_id!))) : arts[s]!;
  const print = renderPage(doc, t, a), edit = renderPage(doc, t, a, { editable: true });
  const m = await eng.measure(doc, t, a);
  const lines = await eng.lines(1);
  return { set: s, doc, html: sha(print.html), editable: sha(edit.html), css: sha(print.css), lines: lines.length, linesHash: sha(JSON.stringify(lines.map((l) => `${l.key}#${l.n}|${l.text}|${l.x0.toFixed(1)}|${l.x1.toFixed(1)}|${l.y0.toFixed(1)}`))), fill: +m.fill.toFixed(5), px: m.body_px };
}

beforeAll(async () => {
  eng = await LayoutEngine.launch();
  const b = await chromium.launch();
  const ta = (await ingestTamil()).sort((x, y) => (x.url! < y.url! ? -1 : 1));
  arts = { "broadsheet-ta": stable(ta, "ta"), "broadsheet-en": stable(placeholders(englishArticles()), "en"), "broadsheet-pa": stable(placeholders(await punjabiArticles(b)), "pa") };
  await b.close();
  const css = Object.fromEntries(SETS.flatMap((s) => set(s).map((t) => [`${s}/${t.id}`, sha(renderPage({ page: { no: 2, size: t.size.id, w_mm: t.size.w_mm, h_mm: t.size.h_mm, template: t.id, body_pt: 9 }, items: [], status: "draft", rev: 1 } as never, t).css)])));
  if (process.env.UPDATE_GOLDEN) {
    const pages: PageGold[] = [];
    for (const p of await planned()) pages.push(await measure(p.set, p.doc));
    writeFileSync(FILE, JSON.stringify({ css, pages }) + "\n");
  }
  if (!existsSync(FILE)) throw new Error("golden file missing");
  gold = JSON.parse(readFileSync(FILE, "utf8"));
  now = { css, pages: [] };
  for (const g of gold.pages) now.pages.push(await measure(g.set, g.doc));
}, 400_000);
afterAll(async () => { await eng?.close(); });

describe("existing template sets render exactly as on main", () => {
  it("the CSS of every existing template is byte for byte the same", () => {
    expect(now.css).toEqual(gold.css);
  });
  it("markup (print and editor), line breaks, fill and body size of every golden page are unchanged", () => {
    expect(now.pages.length).toBeGreaterThanOrEqual(25);
    expect(now.pages.reduce((n, p) => n + p.lines, 0)).toBeGreaterThan(3000);
    for (const [i, g] of gold.pages.entries()) {
      const { doc: _a, ...want } = g, { doc: _b, ...got } = now.pages[i]!;
      expect(got, `${g.set} page ${g.doc.page.no}`).toEqual(want);
    }
  });
  it("auto-plan still produces the same page documents for these sets", async () => {
    const again = await planned();
    expect(again.map((p) => p.doc)).toEqual(gold.pages.map((p) => p.doc));
  }, 400_000);
});
