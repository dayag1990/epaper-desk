/* Sections G and H of the reader: chrome, story view, search, stories list, links, phone bars, every screen size. */
import { expect, test, type Page } from "@playwright/test";

const BASE = `http://127.0.0.1:${process.env.READER_PORT ?? 8185}`;
test.use({ serviceWorkers: "block" });

const desk = { viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false };
const phone = { viewport: { width: 390, height: 844 } };

/** The first page with at least two stories, with them. */
async function storyPage(page: Page) {
  const { sha, pages } = await (await page.request.get(`${BASE}/ed/latest.json`)).json();
  for (let no = 1; no <= pages; no++) {
    const z = await (await page.request.get(`${BASE}/ed/${sha}/pages/${String(no).padStart(4, "0")}/zones.json`)).json();
    const zones = z.zones.filter((q: any) => q.article_id);
    if (zones.length >= 2) return { no, zones: zones as { id: string; article_id: string; title: string; rects: number[][] }[] };
  }
  throw new Error("no page with two stories");
}
async function clickZone(page: Page, z: { rects: number[][] }) {
  const b = (await page.locator(".sheet").boundingBox())!, [x, y, w, h] = z.rects[0]!;
  await page.mouse.click(b.x + (x! + w! / 2) * b.width, b.y + (y! + h! / 2) * b.height);
}

test.describe("story view", () => {
  test.use(desk);
  test("reads the story beside the page, with text sizes, other stories, its own link and Back to page", async ({ page, context }) => {
    const { no, zones } = await storyPage(page);
    await page.goto(`/#/latest/${no}`);
    await expect(page.locator(`.zone[data-zone="${zones[0]!.id}"]`).first()).toBeAttached();
    // hovering shows a thin cyan outline
    const b = (await page.locator(`.zone[data-zone="${zones[0]!.id}"]`).first().boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await expect(page.locator(`.zone[data-zone="${zones[0]!.id}"]`).first()).toHaveCSS("outline-color", "rgb(0, 174, 239)");
    await clickZone(page, zones[0]!);
    const panel = page.getByTestId("story-sheet");
    await expect(panel.locator("h2")).toHaveText(zones[0]!.title);
    await expect(panel.locator("p.text").first()).toBeVisible({ timeout: 15_000 }).catch(async (e) => { console.log("PANEL:", (await panel.innerText()).slice(0, 600)); throw e; });
    await expect(page.locator(".sheet")).toBeVisible(); // the page stays in view
    const art = panel.locator("article");
    await expect(art).toHaveCSS("font-size", "18px");
    await expect(art).toHaveCSS("user-select", "text");
    expect(await art.locator("p.text").first().evaluate((e) => e.getBoundingClientRect().width / parseFloat(getComputedStyle(e).fontSize))).toBeLessThanOrEqual(36);
    await panel.getByRole("button", { name: "Larger text" }).click();
    await expect(art).toHaveCSS("font-size", "20px");
    await panel.getByRole("button", { name: "Smaller text" }).click();
    await expect(art).toHaveCSS("font-size", "18px");
    expect(page.url()).toContain(`/s/${zones[0]!.article_id}`);
    const link = page.url();
    await panel.getByRole("button", { name: "Next story" }).click();
    await expect(panel.locator("h2")).not.toHaveText(zones[0]!.title);
    await panel.getByRole("button", { name: "Previous story" }).click();
    await expect(panel.locator("h2")).toHaveText(zones[0]!.title);
    await panel.getByRole("button", { name: "Back to page" }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator(".zone.hot, .mark")).toHaveCount(0);
    expect(page.url()).not.toContain("/s/");
    // a shared link opens exactly that story
    const other = await context.newPage();
    await other.goto(link);
    await expect(other.getByTestId("story-sheet").locator("h2")).toHaveText(zones[0]!.title);
    await expect(other.locator(`.zone.hot[data-story="${zones[0]!.article_id}"]`).first()).toBeAttached();
    await other.keyboard.press("Escape");
    await expect(other.getByTestId("story-sheet")).toHaveCount(0);
    await expect(other.locator(".zone.hot")).toHaveCount(0);
  });

  test("the browser's Back closes the story; a tap on bare desk closes it too", async ({ page }) => {
    const { no, zones } = await storyPage(page);
    await page.goto(`/#/latest/${no}`);
    await expect(page.locator(`.zone[data-zone="${zones[0]!.id}"]`).first()).toBeAttached();
    await clickZone(page, zones[0]!);
    await expect(page.getByTestId("story-sheet")).toBeVisible();
    await page.goBack();
    await expect(page.getByTestId("story-sheet")).toHaveCount(0);
    await clickZone(page, zones[0]!);
    await expect(page.getByTestId("story-sheet")).toBeVisible();
    await page.waitForTimeout(500);
    const s = (await page.getByTestId("stage").boundingBox())!;
    await page.mouse.click(s.x + 60, s.y + 60);
    await expect(page.getByTestId("story-sheet")).toHaveCount(0);
    await expect(page.locator(".zone.hot")).toHaveCount(0);
  });
});

test.describe("find", () => {
  test.use(desk);
  test("a search result shows page and snippet and jumps to the highlighted story; a tap elsewhere clears it", async ({ page }) => {
    const { no, zones } = await storyPage(page);
    await page.goto("/#/latest/1");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.getByPlaceholder("Search this edition").fill(zones[0]!.title.slice(0, 20));
    const hit = page.getByTestId("hits").locator("button").first();
    await expect(hit).toContainText(/Page \d+/);
    await hit.click();
    await expect(page.locator(".mark").first()).toBeAttached();
    await expect(page.getByTestId("search-panel")).toHaveCount(0);
    expect(no).toBeGreaterThan(0);
    await page.waitForTimeout(500);
    const s = (await page.getByTestId("stage").boundingBox())!;
    await page.mouse.click(s.x + 60, s.y + 60);
    await expect(page.locator(".mark")).toHaveCount(0);
  });
  test("the stories list is grouped by page and opens a story", async ({ page }) => {
    const { no, zones } = await storyPage(page);
    await page.goto("/#/latest/1");
    await page.getByRole("button", { name: "Stories", exact: true }).click();
    const panel = page.getByTestId("stories-panel");
    await expect(panel.getByRole("heading", { name: `Page ${no}`, exact: true })).toBeVisible();
    await panel.getByRole("button", { name: zones[0]!.title }).first().click();
    await expect(page.getByTestId("story-sheet").locator("h2")).toHaveText(zones[0]!.title);
    await expect(page.getByTestId("pageno")).toContainText(`Page ${no} /`);
  });
});

test.describe("chrome on a desk", () => {
  test.use(desk);
  test("the paper's name in a black bar, page selector, PDF download, arrows, collapsible strip, spread, Fit, small footer", async ({ page }) => {
    await page.goto("/#/latest/1");
    await expect(page.locator("header.top")).toHaveCSS("background-color", "rgb(17, 17, 17)");
    await expect(page.locator("header .title")).toHaveText("The Riverton Herald");
    await expect(page.locator(".sheet")).toHaveCSS("outline-width", "1px");
    await expect(page.getByTestId("stage")).toHaveCSS("background-color", "rgb(214, 214, 210)");
    await expect(page.locator("footer")).toContainText("Powered by Forme");
    await expect(page.locator("header")).not.toContainText("Forme");
    await expect(page.getByRole("link", { name: "Download PDF of this page" })).toHaveAttribute("download", /page-1\.pdf$/);
    await page.getByTestId("page-select").selectOption("5");
    await expect(page.getByTestId("pageno")).toHaveText("Page 5 / 24");
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("pageno")).toHaveText("Page 6 / 24");
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(page.getByTestId("pageno")).toHaveText("Page 5 / 24");
    await expect(page.getByTestId("strip")).toBeVisible();
    await page.getByRole("button", { name: "Pages", exact: true }).click();
    await expect(page.getByTestId("strip")).toBeHidden();
    await page.getByRole("button", { name: "Pages", exact: true }).click();
    const one = (await page.locator(".sheet").boundingBox())!;
    const stage = (await page.getByTestId("stage").boundingBox())!;
    expect(one.height).toBeGreaterThan(stage.height - 40); // fit height
    await page.getByRole("button", { name: "Spread" }).click();
    await expect(page.locator(".leaf")).toHaveCount(2);
    await expect(page.getByTestId("page-select").locator("option:checked")).toHaveText("Pages 4–5 of 24");
    expect((await page.locator(".sheet").boundingBox())!.width).toBeCloseTo(one.width * 2, 0);
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("page-select").locator("option:checked")).toHaveText("Pages 6–7 of 24");
    await page.getByRole("button", { name: "Spread" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Fit page" }).click();
    await expect(page.getByTestId("stage")).toHaveAttribute("data-zoom", "1.00");
  });
  test("a date with no edition gets a plain message and a link to the latest", async ({ page }) => {
    await page.goto("/#/2001-01-01/1");
    await expect(page.getByRole("status")).toContainText("There is no published edition for Monday, 1 January 2001.");
    await page.getByRole("link", { name: "Open the latest edition" }).click();
    await expect(page.getByTestId("pageno")).toHaveText("Page 1 / 24");
  });
});

test.describe("phone", () => {
  test.use(phone);
  test("four actions at the bottom, bars slide away while zoomed, the story takes the whole screen", async ({ page }) => {
    const { no, zones } = await storyPage(page);
    await page.goto(`/#/latest/${no}`);
    const nav = page.locator(".bottom nav");
    await expect(nav.getByRole("button")).toHaveText(["Pages", "Stories", "Search", "Share"]);
    const sheet = (await page.locator(".sheet").boundingBox())!;
    expect(sheet.width).toBeGreaterThan(370); // fit width
    await expect(page.getByTestId("strip")).toBeHidden();
    await nav.getByRole("button", { name: "Pages" }).click();
    await expect(page.getByTestId("strip")).toBeVisible();
    await nav.getByRole("button", { name: "Pages" }).click();
    await page.getByRole("button", { name: "Zoom in" }).tap();
    await expect.poll(async () => (await page.locator("header.top").boundingBox())!.y).toBeLessThan(-40);
    await expect.poll(async () => (await page.locator(".bottom").boundingBox())!.y).toBeGreaterThan(840);
    await page.getByRole("button", { name: "Fit page" }).tap();
    await expect.poll(async () => (await page.locator("header.top").boundingBox())!.y).toBe(0);
    await expect(page.locator(`.zone[data-zone="${zones[0]!.id}"]`).first()).toBeAttached();
    const b = (await page.locator(".sheet").boundingBox())!, [x, y, w, h] = zones[0]!.rects[0]!;
    await page.touchscreen.tap(b.x + (x! + w! / 2) * b.width, b.y + (y! + h! / 2) * b.height);
    await expect.poll(async () => page.getByTestId("story-sheet").boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  });
});

// every size of section H, each way up
const sizes = [[360, 740], [390, 844], [768, 1024], [1280, 800], [1440, 900], [1920, 1080]].flatMap(([a, b]) => [[a!, b!], [b!, a!]]);
for (const [w, h] of sizes) {
  test(`${w} × ${h}: nothing cut off, no sideways scroll, every control big enough`, async ({ page }) => {
    await page.setViewportSize({ width: w!, height: h! });
    await page.goto("/#/latest/3");
    await expect(page.locator(".sheet img.base")).toBeVisible();
    const check = () => page.evaluate(() => {
      const bad: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) bad.push("sideways scroll");
      for (const el of document.querySelectorAll<HTMLElement>("header .title, header .date, header .fm-btn, header .fm-select, .bottom .fm-btn, .zoombtns .fm-btn, .panelbar .fm-btn, footer span")) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        const name = el.getAttribute("aria-label") ?? el.textContent!.slice(0, 20);
        if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) bad.push(`off screen: ${name}`);
        if (el.matches(".fm-btn, .fm-select") && (r.height < 43.5 || r.width < 43.5)) bad.push(`small: ${name}`);
        if (el.matches(".fm-btn, .title") && el.scrollWidth > el.clientWidth + 1) bad.push(`cut: ${name}`);
      }
      return bad;
    });
    expect(await check()).toEqual([]);
    // the same with a panel open
    await page.getByRole("button", { name: "Stories", exact: true }).click();
    await expect(page.getByTestId("stories-panel")).toBeVisible();
    expect((await check()).filter((s) => !/off screen: (Zoom|Fit|Download)/.test(s))).toEqual([]);
  });
}
