// Short-story pages, editor side: the REAL editor build breaks every line as the server's PDF does, and the new blocks
// (briefs columns and strips) can be typed into and resized.
import { expect, test, chromium, type Page } from "@playwright/test";
import { PageDocSchema, type PageDoc } from "@epaper/core";
import { exportScreenPdf } from "../../../packages/export/dist/index.js";
import { domLines, domReady, type DomLine, type Template } from "../../../packages/layout/dist/index.js";
import { matchPage, pdfWords, squash } from "../../../tests/ta-type/lib/pdf.js";

const API = `http://127.0.0.1:${process.env.E2E_SHORT_API ?? 8711}`;
interface Ed { pages: { id: string; no: number; doc: PageDoc; template_id: string }[]; templates: Template[]; articles: any[] }
const fetchEd = async (request: any): Promise<Ed> => (await request.get(`${API}/v1/editions/ed_short`, { headers: { "x-mock-user": "ana" } })).json();

test.beforeEach(async ({ request }) => { await request.post(`${API}/__reset`); });

async function open(page: Page) {
  await page.addInitScript(([cfg]) => { (window as any).__EPAPER_CONFIG__ = cfg; }, [{ apiBase: API, mockUser: "ana", edition: "ed_short", zoom: 1, autosaveMs: 300, lockPollMs: 700, retryMs: 500 }]);
  await page.goto("/");
  await expect(page.getByTestId("fill-meter")).toContainText(/%/, { timeout: 30000 });
}
async function show(page: Page, no: number) {
  if (no !== 1) await page.getByTestId(`page-tab-${no}`).click();
  await expect(page.locator(`.page[data-page="${no}"]`)).toBeVisible();
  await page.evaluate(domReady);
  await page.waitForTimeout(400);
}

test("every body, headline and kicker line of every short story is the same line in the editor and in the PDF", async ({ page, request }) => {
  const ed = await fetchEd(request);
  expect(ed.pages.length).toBeGreaterThanOrEqual(3);
  const browser = await chromium.launch();
  const pdf = await exportScreenPdf({ paper: "verdan", date: "2026-12-02", pages: ed.pages.map((p) => ({ doc: p.doc, template: ed.templates.find((t) => t.id === p.doc.page.template)! })), articles: ed.articles, browser });
  await browser.close();
  const ws = pdfWords(pdf.edition.bytes);
  await open(page);
  let n = 0;
  for (const p of ed.pages) {
    await show(page, p.no);
    const lines: DomLine[] = await page.evaluate(domLines);
    const short: string[] = await page.locator(".page .story.sh").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.item!));
    const k = ((381 / 25.4) * 72) / ed.templates[0]!.canvas_px;
    const { matched } = matchPage(lines, ws.filter((w) => w.page === p.no), k);
    for (const m of matched.filter((x) => short.includes(x.line.key.split(".")[0]!) && /\.(body\.\d+|head|kicker)$/.test(x.line.key))) {
      expect(squash(m.pdf).toLowerCase(), `${m.line.key}#${m.line.n} page ${p.no}`).toBe(squash(m.line.text).toLowerCase());
      n++;
    }
    // the editor's own refit leaves the page at its stored size, full and not over
    await expect(page.getByTestId("fill-meter")).toContainText(/(8[5-9]|9\d|100)%/);
  }
  console.log(`SHORT-STORY LINE PROOF (editor build): ${n} lines of short stories on ${ed.pages.length} pages match the PDF`);
  expect(n).toBeGreaterThan(80);
});

test("a brief can be typed into and its group resized as one; the saved page keeps the layout", async ({ page, request }) => {
  const ed = await fetchEd(request);
  const target = ed.pages.find((p) => p.doc.items.filter((i) => i.rank === "brief").length >= 2)!;
  const briefs = target.doc.items.filter((i) => i.rank === "brief");
  const brief = briefs[1]!;
  await open(page);
  await show(page, target.no);
  const blk = page.locator(`.page .story[data-item="${brief.id}"]`);
  await blk.locator(".head").dblclick();
  await page.keyboard.press("End");
  await page.keyboard.type(" today");
  const saved = async () => (await fetchEd(request)).pages.find((p) => p.id === target.id)!.doc;
  await expect.poll(async () => (await saved()).items.find((i) => i.id === brief.id)!.text!.head, { timeout: 15000 }).toContain("today");
  await page.keyboard.press("Escape");
  const before = (await saved()).items.find((i) => i.id === brief.id)!.span!;
  await expect(blk).toHaveAttribute("aria-pressed", "true");
  await blk.focus();
  await page.keyboard.press(before >= 8 ? "Shift+ArrowLeft" : "Shift+ArrowRight");
  const want = before >= 8 ? before - 1 : before + 1;
  await expect.poll(async () => (await saved()).items.filter((i) => i.group === brief.group).map((i) => i.span), { timeout: 15000 }).toEqual(briefs.filter((b) => b.group === brief.group).map(() => want));
  const doc = await saved();
  expect(PageDocSchema.safeParse(doc).success).toBe(true);
  expect(doc.page.layout).toBe(target.doc.page.layout);
  await expect(page.locator(`.page .brg[data-group="${brief.group}"]`)).toHaveCount(1);
});
