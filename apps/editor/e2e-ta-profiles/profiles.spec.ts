// New Tamil profiles, editor side: the REAL editor build against the mock API serving the profile's edition.
//  - 3 Tamil pages and the hard-case page, per justification mode: every line in the editor = the line in the server PDF,
//    at editor zoom 1 and 0.5, and no break puts a pulli consonant at the start of a line (a word that itself opens with one may);
//  - typing in a paragraph: the saved page holds the clean text (no <wbr>, no zero-width characters), the editor breaks the new
//    text like the server does, and the frozen lines come back after leaving the field.
import { expect, test, chromium, type Page } from "@playwright/test";
import { exportScreenPdf } from "../../../packages/export/dist/index.js";
import type { PageDoc } from "@epaper/core";
import { domLines, domReady, startsWithPulli, type DomLine, type Template } from "../../../packages/layout/dist/index.js";
import { brokenPulliLines, matchPage, pdfWords, squash } from "../../../tests/ta-type/lib/pdf.js";

const MODES = [{ name: "word", api: "http://127.0.0.1:8185" }, { name: "inter-character", api: "http://127.0.0.1:8186" }] as const;
const PAGES = [1, 3, 5, 9];
const textsOf = (doc: PageDoc) => doc.items.flatMap((i) => [i.text?.head ?? "", i.text?.sub ?? "", ...(i.text?.body ?? [])]);
interface Ed { pages: { id: string; no: number; doc: PageDoc }[]; templates: Template[]; articles: any[] }

const edition = async (request: any, api: string): Promise<Ed> => (await request.get(`${api}/v1/editions/ed_ta`, { headers: { "x-mock-user": "ana" } })).json();
async function openAt(page: Page, api: string, zoom: number) {
  await page.addInitScript(([cfg]) => { (window as any).__EPAPER_CONFIG__ = cfg; }, [{ apiBase: api, mockUser: "ana", edition: "ed_ta", zoom, autosaveMs: 300, lockPollMs: 700, retryMs: 500 }]);
  await page.goto("/");
  await expect(page.getByTestId("fill-meter")).toContainText(/%/, { timeout: 60000 });
}
async function show(page: Page, no: number) {
  if (no !== 1 || !(await page.locator('.page[data-page="1"]').count())) await page.getByTestId(`page-tab-${no}`).click();
  await expect(page.locator(`.page[data-page="${no}"]`)).toBeVisible();
  await expect(page.getByTestId("fill-meter")).toContainText(/%/, { timeout: 60000 });
  await page.evaluate(domReady);
}
async function settled(page: Page): Promise<DomLine[]> {
  await page.waitForTimeout(200);
  const a = await page.evaluate(domLines);
  await page.waitForTimeout(150);
  const b = await page.evaluate(domLines);
  expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  return b;
}
async function pdfLines(ed: Ed, docs: PageDoc[]) {
  const browser = await chromium.launch();
  const pages = docs.map((doc) => ({ doc, template: ed.templates.find((t) => t.id === doc.page.template)! }));
  const pdf = await exportScreenPdf({ paper: "ta", date: "2026-11-24", pages, articles: ed.articles, browser });
  await browser.close();
  return pdfWords(pdf.edition.bytes);
}
function compare(lines: DomLine[], ws: ReturnType<typeof pdfWords>, no: number, template: Template): number {
  const k = ((template.size.w_mm / 25.4) * 72) / template.canvas_px;
  const { matched, stray } = matchPage(lines, ws, k);
  expect(stray.map((w) => w.text), `PDF page ${no}: words not on any editor line`).toEqual([]);
  for (const m of matched) {
    // a caption and its credit run are two text elements of one printed line: the "·" between them belongs to the credit
    const bare = (s: string) => (/\.(cap|credit)$/.test(m.line.key) ? squash(s).replace(/·/g, "") : squash(s));
    expect(bare(m.pdf), `PDF differs from editor line ${m.line.key}#${m.line.n} on page ${no}`).toBe(bare(m.line.text));
    expect(bare(m.pdf).startsWith(bare(m.line.first))).toBe(true);
  }
  return matched.length;
}

for (const mode of MODES) {
  test(`${mode.name}: editor lines = PDF lines on 3 Tamil pages and the hard cases, zoom 1 and 0.5; no line starts with a pulli`, async ({ browser, request }) => {
    const ed = await edition(request, mode.api);
    const runs: Record<number, Record<number, DomLine[]>> = {};
    for (const zoom of [1, 0.5]) {
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
      const page = await ctx.newPage();
      await openAt(page, mode.api, zoom);
      runs[zoom] = {};
      for (const no of PAGES) { await show(page, no); runs[zoom]![no] = await settled(page); }
      if (mode.name === "inter-character") expect(await page.locator(".page p[data-frozen] .ln").count()).toBeGreaterThan(20);
      else expect(await page.locator(".page p[data-frozen]").count()).toBe(0);
      await ctx.close();
    }
    const docs = PAGES.map((n) => ed.pages.find((p) => p.no === n)!.doc);
    const ws = await pdfLines(ed, docs);
    let total = 0, pulli = 0, initial = 0;
    PAGES.forEach((no, i) => {
      const t = (ls: DomLine[]) => ls.map((l) => `${l.key}#${l.n}|${l.text}`);
      expect(t(runs[0.5]![no]!), `page ${no} zoom 0.5`).toEqual(t(runs[1]![no]!));
      total += compare(runs[1]![no]!, ws.filter((w) => w.page === i + 1), no, ed.templates.find((x) => x.id === docs[i]!.page.template)!);
      const r = brokenPulliLines(runs[1]![no]!, textsOf(docs[i]!), startsWithPulli);
      pulli += r.broken.length;
      initial += r.wordInitial.length;
    });
    expect(pulli, "breaks that put a pulli consonant at the start of a line").toBe(0);
    expect(total).toBeGreaterThan(700);
    console.log(`PROFILE PROOF ${mode.name}: ${total} editor lines on ${PAGES.length} pages = PDF lines; 0 breaks put a pulli first; ${initial} lines begin with a word that itself opens with one`);
  });

  test(`${mode.name}: typing in a paragraph round-trips clean text and still breaks like the server`, async ({ page, request }) => {
    await request.post(`${mode.api}/__reset`);
    const before = await edition(request, mode.api);
    await openAt(page, mode.api, 1);
    await show(page, 3);
    const target = before.pages.find((p) => p.no === 3)!.doc.items.find((i) => i.kind === "story")!;
    const para = page.locator(`.story[data-item="${target.id}"] .body > p`).first();
    await para.dblclick({ position: { x: 30, y: 5 } });
    // in the story being typed in the lines are not frozen
    expect(await page.locator(`.story[data-item="${target.id}"] p[data-frozen]`).count()).toBe(0);
    // caret to the very end of the first paragraph, then type
    await para.evaluate((p) => { const r = document.createRange(); r.selectNodeContents(p); r.collapse(false); const s = getSelection()!; s.removeAllRanges(); s.addRange(r); });
    const typed = " அளிக்கப்படுவதாகத் தெரிவிக்கப்பட்டுள்ளது 2026-11-17 வரை";
    await page.keyboard.type(typed);
    // the caret stayed where it was while the break markup was rebuilt: one more character lands at the end
    await page.keyboard.type(".");
    const want = (target.text!.body[0] + typed + ".").replace(/\s+/g, " ").trim();
    await expect.poll(() => para.evaluate((p) => p.textContent!.replace(/\s+/g, " ").trim())).toBe(want);
    expect(await para.evaluate((p) => p.innerHTML)).toContain("<wbr>");
    expect(await para.evaluate((p) => p.querySelector(".nw:last-of-type") != null)).toBe(true);
    await page.keyboard.press("Escape");
    let saved: PageDoc | undefined;
    await expect.poll(async () => { saved = (await edition(request, mode.api)).pages.find((p) => p.no === 3)!.doc; return saved.items.find((i) => i.id === target.id)!.text!.body[0]; }, { timeout: 20000 }).toBe(want);
    const json = JSON.stringify(saved);
    expect(json).not.toMatch(/<wbr|<span|[\u200b\u00ad\u00a0]/);
    expect(saved!.items.map((i) => i.text?.body.length)).toEqual(before.pages.find((p) => p.no === 3)!.doc.items.map((i) => i.text?.body.length));
    // every other story's text is exactly what it was
    for (const it of before.pages.find((p) => p.no === 3)!.doc.items) if (it.id !== target.id) expect(saved!.items.find((i) => i.id === it.id)!.text).toEqual(it.text);
    if (mode.name === "inter-character") await expect.poll(() => page.locator(`.story[data-item="${target.id}"] p[data-frozen]`).count()).toBeGreaterThan(0);
    const lines = await settled(page);
    // the server's PDF of the SAVED page breaks like the editor after the edit (same size: the one the editor saved)
    const ws = await pdfLines(before, [saved!]);
    const n = compare(lines, ws, 3, before.templates.find((x) => x.id === saved!.page.template)!);
    expect(lines.filter((l) => startsWithPulli(l.text))).toEqual([]);
    console.log(`EDIT ROUND TRIP ${mode.name}: saved text clean; ${n} lines after the edit = PDF lines`);
  });
}
