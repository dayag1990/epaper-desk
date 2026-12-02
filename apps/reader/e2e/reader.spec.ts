import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(resolve(here, "../../../fixtures/english-15.json"), "utf8"));
const byId = new Map<string, { url: string; headline: string }>(fx.articles.map((a: any) => [a.id, a]));
const BASE = `http://127.0.0.1:${process.env.READER_PORT ?? 8185}`;
const THIRD = `http://127.0.0.1:${process.env.THIRD_PARTY_PORT ?? 8186}`;

async function sheetBox(page: Page) {
  const b = await page.locator(".sheet").boundingBox();
  if (!b) throw new Error("no sheet");
  return b;
}
async function swipe(page: Page, dir: -1 | 1) {
  const m = page.mouse;
  const y = 300, from = dir > 0 ? 330 : 70, to = dir > 0 ? 60 : 340;
  await m.move(from, y); await m.down(); await m.move((from + to) / 2, y, { steps: 4 }); await m.move(to, y, { steps: 4 }); await m.up();
}
/** A drawing from the PDF covers what is in view, at no less than the screen's own pixels. */
async function expectSharp(page: Page) {
  await expect.poll(() => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>(".sharp canvas"), sheet = document.querySelector(".sheet")!, stage = document.querySelector(".stage")!;
    if (!c) return "no drawing";
    const r = c.getBoundingClientRect(), s = sheet.getBoundingClientRect(), v = stage.getBoundingClientRect();
    const sharp = c.width / r.width / Math.min(devicePixelRatio, 3);
    if (sharp < 0.7) return `soft: ${sharp}`;
    const need = { l: Math.max(s.left, v.left), t: Math.max(s.top, v.top), r: Math.min(s.right, v.right), b: Math.min(s.bottom, v.bottom) };
    if (r.left > need.l + 1 || r.top > need.t + 1 || r.right < need.r - 1 || r.bottom < need.b - 1) return "does not cover the view";
    // it is not an empty sheet
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4 * 97) if (d[i]! < 120) dark++;
    return dark > 20 ? "sharp" : `blank: ${dark}`;
  }), { timeout: 15_000 }).toBe("sharp");
}
async function latest(page: Page) {
  const l = await (await page.request.get(`${BASE}/ed/latest.json`)).json();
  return l as { sha: string; pages: number };
}
async function zonesOf(page: Page, n: number) {
  const { sha } = await latest(page);
  return (await (await page.request.get(`${BASE}/ed/${sha}/pages/${String(n).padStart(4, "0")}/zones.json`)).json()) as { zones: { id: string; article_id: string | null; title: string; url: string | null; rects: number[][] }[] };
}

test("open, swipe to page 3, tap a story zone: the story opens, and from it the site's own article", async ({ page, context }) => {
  // the publisher's site is not running here: answer for it so the popup URL is observable
  await context.route("http://127.0.0.1:8190/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>article</title>" }));
  await page.goto("/#/latest/1");
  await expect(page.getByTestId("pageno")).toHaveText("Page 1 / 24");
  await expect(page.locator(".sheet img.base")).toBeVisible();
  await swipe(page, 1);
  await expect(page.getByTestId("pageno")).toHaveText("Page 2 / 24");
  await swipe(page, 1);
  await expect(page.getByTestId("pageno")).toHaveText("Page 3 / 24");
  await expect(page.getByTestId("strip").locator("[aria-current=true]")).toHaveAttribute("aria-label", "Page 3");

  // wait until the zones for page 3 are on screen
  const zs = (await zonesOf(page, 3)).zones.filter((z) => z.article_id && byId.has(z.article_id));
  expect(zs.length).toBeGreaterThan(0);
  await expect(page.locator(".zone").first()).toBeAttached();
  for (const z of zs.slice(0, 3)) {
    const box = await sheetBox(page);
    const [x, y, w, h] = z.rects[0];
    await page.mouse.click(box.x + (x + w / 2) * box.width, box.y + (y + h / 2) * box.height);
    await expect(page.getByTestId("story-sheet")).toBeVisible();
    await expect(page.locator(`.zone.hot[data-zone="${z.id}"]`).first()).toBeAttached();
    const popup = context.waitForEvent("page");
    await page.getByTestId("read-on-site").click();
    const p = await popup;
    await p.waitForLoadState();
    expect(p.url()).toBe(byId.get(z.article_id!)!.url);
    await p.close();
    // closing the story leaves nothing highlighted on the page
    await page.getByRole("button", { name: "Back to page" }).click();
    await expect(page.getByTestId("story-sheet")).toHaveCount(0);
    await expect(page.locator(".zone.hot, .mark")).toHaveCount(0);
  }
});

test("double tap zooms through the image levels", async ({ page }) => {
  await page.goto("/#/latest/1");
  const stage = page.getByTestId("stage");
  await expect(stage).toHaveAttribute("data-level", "400");
  const box = (await stage.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + 150;
  await page.mouse.click(cx, cy, { clickCount: 2, delay: 30 });
  await expect(stage).toHaveAttribute("data-level", "1600");
  await page.mouse.click(cx, cy, { clickCount: 2, delay: 30 });
  await expect(stage).toHaveAttribute("data-zoom", "5.00");
  await expectSharp(page);
});

test.describe("no page PDF", () => {
  test.use({ serviceWorkers: "block" }); // so the made-up 404 below is what the reader gets
  test("when the page PDF cannot be had, double tap still reaches the largest picture", async ({ page }) => {
    await page.route("**/page.pdf", (r) => r.fulfill({ status: 404, body: "" }));
    await page.goto("/#/latest/1");
    const stage = page.getByTestId("stage");
    await expect(stage).toHaveAttribute("data-level", "400");
    const box = (await stage.boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + 150;
    await page.mouse.click(cx, cy, { clickCount: 2, delay: 30 });
    await expect(stage).toHaveAttribute("data-level", "1600");
    await page.mouse.click(cx, cy, { clickCount: 2, delay: 30 });
    await expect(stage).toHaveAttribute("data-level", "3200");
    await expect(page.locator(".sheet img.hi")).toHaveAttribute("src", /w3200\.webp/);
  });
});

test("search finds a headline and jumps to its page", async ({ page }) => {
  await page.goto("/#/latest/1");
  await page.getByRole("button", { name: "Search" }).click();
  // pick a headline whose zone sits on a page after 1, from the real zones
  const { pages } = await latest(page);
  let target: { title: string; no: number } | null = null;
  for (let n = 2; n <= pages && !target; n++) {
    const z = (await zonesOf(page, n)).zones.find((q) => q.article_id && byId.has(q.article_id));
    if (z) target = { title: byId.get(z.article_id!)!.headline, no: n };
  }
  expect(target).not.toBeNull();
  await page.getByPlaceholder("Search this edition").fill(target!.title.slice(0, 24));
  const hit = page.getByTestId("hits").locator("button").first();
  await expect(hit).toContainText(`Page ${target!.no}`);
  await hit.click();
  await expect(page.getByTestId("pageno")).toHaveText(`Page ${target!.no} / 24`);
});

test("reload in airplane mode still shows the edition", async ({ page, context }) => {
  await page.goto("/#/latest/2");
  await expect(page.getByTestId("offline-ready")).toBeVisible({ timeout: 45_000 });
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => 0));
  await page.reload();
  await expect(page.getByTestId("pageno")).toHaveText("Page 2 / 24");
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId("pageno")).toHaveText("Page 2 / 24");
  const ok = await page.locator(".sheet img.base").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0);
  expect(ok).toBe(true);
  await swipe(page, 1);
  await expect(page.getByTestId("pageno")).toHaveText("Page 3 / 24");
  await expect.poll(() => page.locator(".sheet img.base").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  await context.setOffline(false);
});

test("embed.js on a plain page shows the cover and opens the reader", async ({ page, context }) => {
  await page.goto(`${THIRD}/embed-test.html`);
  const frame = page.frameLocator("iframe[data-epaper-frame]");
  const cover = frame.getByTestId("cover");
  await expect(cover).toBeVisible();
  await expect(cover.locator("img")).toHaveJSProperty("complete", true);
  await expect.poll(async () => (await page.locator("iframe[data-epaper-frame]").boundingBox())!.height).toBeGreaterThan(480);
  const popup = context.waitForEvent("page");
  await cover.click();
  const p = await popup;
  await expect(p).toHaveURL(new RegExp(`^${BASE.replace(/\./g, "\\.")}/.*#/latest/1$`));
  await expect(p.getByTestId("pageno")).toHaveText("Page 1 / 24");
});

test("20 of 20 sampled taps open the right story", async ({ page, context }) => {
  await context.route("http://127.0.0.1:8190/**", (r) => r.fulfill({ contentType: "text/html", body: "<title>article</title>" }));
  const { pages } = await latest(page);
  const sample: { no: number; z: Awaited<ReturnType<typeof zonesOf>>["zones"][number] }[] = [];
  for (let n = 1; n <= pages && sample.length < 20; n++)
    for (const z of (await zonesOf(page, n)).zones) if (z.article_id && byId.has(z.article_id) && sample.length < 20) sample.push({ no: n, z });
  expect(sample).toHaveLength(20);
  let ok = 0;
  for (const { no, z } of sample) {
    await page.goto(`/#/latest/${no}`);
    await expect(page.getByTestId("pageno")).toHaveText(`Page ${no} / 24`);
    await expect(page.locator(`.zone[data-zone="${z.id}"]`).first()).toBeAttached();
    const box = await sheetBox(page);
    // tap inside the zone's first rect, near its top-left so overlapping smaller zones are unlikely
    const [x, y, w, h] = z.rects[0];
    await page.mouse.click(box.x + (x + w / 2) * box.width, box.y + (y + h / 2) * box.height);
    await expect(page.getByTestId("story-sheet")).toBeVisible();
    const popup = context.waitForEvent("page");
    await page.getByTestId("read-on-site").click();
    const p = await popup;
    await p.waitForLoadState();
    if (p.url() === byId.get(z.article_id!)!.url) ok++;
    await p.close();
    await page.getByRole("button", { name: "Back to page" }).click();
  }
  expect(ok).toBe(20);
});

test("live: when the newsroom re-exports the edition, the open pages refresh by themselves (no reload) and say so", async ({ page, request }) => {
  await page.goto("/?poll=300#/latest/2");
  await expect(page.getByTestId("pageno")).toHaveText("Page 2 / 24");
  await expect(page.locator("header .date")).toHaveText("Wednesday, 18 November 2026");
  await request.post(`${BASE}/__bump`);
  await expect(page.locator("header .date")).toHaveText("Thursday, 19 November 2026", { timeout: 8000 });
  await expect(page.getByTestId("note")).toContainText("This edition was updated");
  await expect(page.getByTestId("pageno")).toHaveText("Page 2 / 24"); // still on the page being read
});

test("the public reader has no Editor, Admin or Ops desk link and never asks who is signed in", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => { if (/\/v1\/(me|auth)\b/.test(r.url())) asked.push(r.url()); });
  await page.goto("/#/latest/1");
  await expect(page.locator(".sheet img.base")).toBeVisible();
  await expect(page.getByRole("link", { name: /editor|admin|ops desk/i })).toHaveCount(0);
  await expect(page.locator('a[href*="admin"], a[href*="8100"], a[href*="8101"], a[href*="app."]')).toHaveCount(0);
  await expect(page.getByTestId("sign-out")).toHaveCount(0);
  expect(asked).toEqual([]);
});

test.describe("narrow phone", () => {
  test.use({ viewport: { width: 360, height: 740 } });
  test("the paper's name is shown in full at 360 px, with the date in words", async ({ page }) => {
    await page.goto("/#/latest/1");
    const title = page.locator("header .title");
    await expect(title).toHaveText("The Riverton Herald");
    // (the live-refresh test above may have moved the static edition on by a day)
    await expect(page.locator("header .date")).toHaveText(/^(Wednesday, 18|Thursday, 19) November 2026$/);
    const m = await title.evaluate((e) => ({ over: e.scrollWidth - e.clientWidth, tall: e.scrollHeight - e.clientHeight, right: e.getBoundingClientRect().right, style: getComputedStyle(e).textOverflow }));
    expect(m.over).toBeLessThanOrEqual(0);
    expect(m.style).not.toBe("ellipsis");
    expect(m.right).toBeLessThanOrEqual(360);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await expect(page).toHaveTitle(/^The Riverton Herald/);
  });
});

test("embed mode shows only the cover", async ({ page }) => {
  await page.goto("/?embed=1#/latest/1");
  await expect(page.getByTestId("cover")).toBeVisible();
  await expect(page.locator("header")).toHaveCount(0);
});

for (const device of [{ name: "phone", viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }, { name: "desktop", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false }]) {
  const { name, ...use } = device;
  test.describe(`sharp on zoom alone, ${name}`, () => {
    test.use({ ...use, serviceWorkers: "block" });
    test("zooming with + draws the page sharp at every step, without opening anything or leaving the tab", async ({ page }) => {
      await page.goto("/#/latest/1");
      await expectSharp(page);
      for (const zoom of ["1.95", "3.81"]) {
        for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Zoom in" }).click();
        await expect(page.getByTestId("stage")).toHaveAttribute("data-zoom", zoom);
        await expectSharp(page);
      }
      await expect(page.getByTestId("story-sheet")).toHaveCount(0);
      // the page is drawn at its size, never stretched as a layer (the old cause of a soft page until the tab was left)
      const css = await page.locator(".sheet").evaluate((e) => [getComputedStyle(e).transform, getComputedStyle(e).willChange]);
      expect(css).toEqual(["none", "auto"]);
    });
  });
}
