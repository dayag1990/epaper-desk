import { expect, test, type Page } from "@playwright/test";

/** Where the page and the view are, in screen pixels. */
async function boxes(page: Page) {
  const s = (await page.locator(".sheet").boundingBox())!, v = (await page.getByTestId("stage").boundingBox())!;
  return { s, v };
}
const leftGap = async (page: Page) => { const { s, v } = await boxes(page); return s.x - v.x; };
const rightGap = async (page: Page) => { const { s, v } = await boxes(page); return v.x + v.width - (s.x + s.width); };

test.describe("desktop zoom buttons", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, serviceWorkers: "block" });

  test("one + click keeps the page centred, 1.25x per click, and the centre of the view stays put", async ({ page }) => {
    await page.goto("/#/latest/1");
    await expect(page.locator(".sheet img.base")).toBeVisible();
    const a = await boxes(page);
    await page.getByRole("button", { name: "Zoom in" }).click();
    const b = await boxes(page);
    expect(b.s.width / a.s.width).toBeCloseTo(1.25, 2);
    expect(Math.abs((await leftGap(page)) - (await rightGap(page)))).toBeLessThan(2); // no black half
    for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    const c = await boxes(page);
    // the page point under the middle of the view is still the middle of the page
    const fx = (c.v.x + c.v.width / 2 - c.s.x) / c.s.width, fy = (c.v.y + c.v.height / 2 - c.s.y) / c.s.height;
    expect(fx).toBeCloseTo(0.5, 2);
    expect(fy).toBeCloseTo(0.5, 2);
    for (let i = 0; i < 7; i++) await page.getByRole("button", { name: "Zoom out" }).click();
    const d = await boxes(page);
    expect(d.s.width).toBeCloseTo(a.s.width, 0);
    expect(d.s.x).toBeCloseTo(a.s.x, 0);
  });

  test("the zoom buttons never open a story, however fast they are clicked", async ({ page, context }) => {
    let popups = 0;
    context.on("page", () => popups++);
    await page.goto("/#/latest/3");
    await expect(page.locator(".zone").first()).toBeAttached();
    // put a story under the buttons: make every zone cover the whole page
    await page.route("**/zones.json", (r) => r.fulfill({ json: { page: 3, image: { w: 1, h: 1 }, zones: [{ id: "all", article_id: "a", title: "Everywhere", url: "http://127.0.0.1:1/x", rects: [[0, 0, 1, 1]], confidence: 1, source: "auto" }] } }));
    await page.reload();
    await expect(page.locator('.zone[data-zone="all"]')).toBeAttached();
    for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.waitForTimeout(200);
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.waitForTimeout(700);
    expect(popups).toBe(0);
    await expect(page.getByTestId("story-sheet")).toHaveCount(0);
    await expect(page.locator(".zone.hot")).toHaveCount(0);
  });
});

const anywhere = { page: 3, image: { w: 1, h: 1 }, zones: [{ id: "all", article_id: "a", title: "Everywhere", url: null, rects: [[0, 0, 1, 1]], confidence: 1, source: "auto" }] };
/** The whole page is one story, so any touch that counts as a tap would open it. */
async function allStory(page: Page) {
  await page.route("**/zones.json", (r) => r.fulfill({ json: anywhere }));
  await page.goto("/#/latest/3");
  await expect(page.locator('.zone[data-zone="all"]')).toBeAttached();
}
const zoomOf = async (page: Page) => Number(await page.getByTestId("stage").getAttribute("data-zoom"));
const noStory = async (page: Page) => {
  await page.waitForTimeout(600);
  await expect(page.getByTestId("story-sheet")).toHaveCount(0);
  await expect(page.locator(".zone.hot")).toHaveCount(0);
};

test.describe("desktop mouse and wheel", () => {
  test.use({ viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false, serviceWorkers: "block" });

  test("a drag pans and stops at the page edge; it is never a tap; a deliberate click still opens the story", async ({ page }) => {
    await allStory(page);
    for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    const a = await boxes(page);
    await page.mouse.move(700, 400); await page.mouse.down(); await page.mouse.move(760, 480, { steps: 6 }); await page.mouse.up();
    const b = await boxes(page);
    expect(b.s.x - a.s.x).toBeCloseTo(60, 0);
    expect(b.s.y - a.s.y).toBeCloseTo(80, 0);
    await page.mouse.move(700, 300); await page.mouse.down(); await page.mouse.move(1439, 899, { steps: 6 }); await page.mouse.up();
    for (let i = 0; i < 4; i++) { await page.mouse.move(100, 200); await page.mouse.down(); await page.mouse.move(1400, 880, { steps: 6 }); await page.mouse.up(); }
    const c = await boxes(page);
    expect(c.s.x).toBeCloseTo(c.v.x, 0);
    expect(c.s.y).toBeCloseTo(c.v.y, 0);
    await noStory(page);
    await page.mouse.click(700, 400);
    await expect(page.getByTestId("story-sheet")).toBeVisible();
  });

  test("the wheel scrolls the zoomed page; ctrl + wheel zooms at the pointer", async ({ page }) => {
    await allStory(page);
    await page.mouse.move(720, 450);
    await page.mouse.wheel(0, 300);
    expect(await zoomOf(page)).toBe(1);
    for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    const a = await boxes(page);
    await page.mouse.move(720, 450);
    await page.mouse.wheel(0, 100);
    await expect.poll(async () => (await boxes(page)).s.y).toBeCloseTo(a.s.y - 100, 0);
    const before = await boxes(page);
    const fx = (800 - before.s.x) / before.s.width;
    await page.mouse.move(800, 500);
    await page.keyboard.down("Control"); await page.mouse.wheel(0, -100); await page.keyboard.up("Control");
    await expect.poll(async () => (await boxes(page)).s.width / before.s.width).toBeGreaterThan(1.2);
    const after = await boxes(page);
    expect((800 - after.s.x) / after.s.width).toBeCloseTo(fx, 2);
    await noStory(page);
  });
});

test.describe("phone touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, serviceWorkers: "block" });

  type P = { x: number; y: number; id: number };
  async function touches(page: Page) {
    const cdp = await page.context().newCDPSession(page);
    return (type: "touchStart" | "touchMove" | "touchEnd", points: P[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
  }

  test("a two-finger pinch zooms around its midpoint and opens nothing", async ({ page }) => {
    await allStory(page);
    const send = await touches(page);
    const a = await boxes(page);
    const m = { x: 160, y: a.v.y + a.v.height / 2 };
    const fx = (m.x - a.s.x) / a.s.width, fy = (m.y - a.s.y) / a.s.height;
    const at = (d: number): P[] => [{ x: m.x - d, y: m.y, id: 1 }, { x: m.x + d, y: m.y, id: 2 }];
    await send("touchStart", at(30).slice(0, 1));
    await send("touchStart", at(30));
    for (let d = 35; d <= 90; d += 5) await send("touchMove", at(d));
    await send("touchEnd", []);
    await expect.poll(() => zoomOf(page)).toBeCloseTo(3, 1);
    const b = await boxes(page);
    expect((m.x - b.s.x) / b.s.width).toBeCloseTo(fx, 2);
    expect((m.y - b.s.y) / b.s.height).toBeCloseTo(fy, 2);
    await noStory(page);

    // a one-finger drag moves the zoomed page and opens nothing
    await send("touchStart", [{ x: 200, y: 400, id: 3 }]);
    for (let i = 1; i <= 6; i++) await send("touchMove", [{ x: 200 + i * 10, y: 400, id: 3 }]);
    await send("touchEnd", []);
    expect((await boxes(page)).s.x).toBeGreaterThan(b.s.x + 40);
    await noStory(page);

    // a deliberate tap opens the story
    await page.touchscreen.tap(200, 400);
    await expect(page.getByTestId("story-sheet")).toBeVisible();
  });

  test("tapping + and − by touch never opens a story and keeps the page centred", async ({ page }) => {
    await allStory(page);
    for (const name of ["Zoom in", "Zoom in", "Zoom in", "Zoom out"]) await page.getByRole("button", { name }).tap();
    expect(await zoomOf(page)).toBeCloseTo(1.56, 2);
    const b = await boxes(page);
    expect((b.v.x + b.v.width / 2 - b.s.x) / b.s.width).toBeCloseTo(0.5, 2);
    await noStory(page);
  });
});
