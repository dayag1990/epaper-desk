import { expect, test, type Page } from "@playwright/test";

const MOCK = "http://127.0.0.1:8171";
const ADMIN = "/admin/";

test.beforeEach(async ({ request }) => { await request.get(`${MOCK}/__reset`); await request.get(`${MOCK}/__public?on=1`); });

async function login(page: Page, who: "editor" | "viewer") {
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill(`${who}@desk.test`);
  await page.getByLabel("Password").fill(`${who}-pass-123`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("role")).toHaveText(who);
}

test("import: add a feed, plain errors, sync, run edition, PDF, private preview, publish asks first", async ({ page }) => {
  await login(page, "editor");
  await page.getByRole("link", { name: "Sources" }).click();
  // on the public address the website wizard is not offered
  await expect(page.getByTestId("import")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add a source" })).toHaveCount(0);
  const feed = page.getByLabel("News feed address (RSS or Atom)");
  const add = page.getByRole("button", { name: "Add feed" });
  for (const [url, words] of [["http://127.0.0.1/feed", "private network"], ["https://x.example/webpage", "not an RSS or Atom feed"], ["https://x.example/huge", "bigger than 5 MB"], ["https://slow.example/", "took too long"]] as const) {
    await feed.fill(url);
    await add.click();
    await expect(page.getByTestId("import").getByRole("alert")).toContainText(words);
  }
  await expect(page.getByTestId("import-source")).toHaveCount(0);
  await feed.fill("https://x.example/brief");
  await add.click();
  await expect(page.getByTestId("import")).toContainText("all with only a short summary (they will be set as briefs)");
  await expect(page.getByTestId("run-edition")).toHaveCount(0);
  await page.locator('input[type="file"]').setInputFiles({ name: "evil.xml", mimeType: "text/xml", buffer: Buffer.from("<!DOCTYPE x><content/>") });
  await expect(page.getByTestId("import").getByRole("alert")).toContainText("DOCTYPE");
  await page.locator('input[type="file"]').setInputFiles({ name: "poc.cxml", mimeType: "text/xml", buffer: Buffer.from("<content/>") });
  await expect(page.getByTestId("import-source")).toHaveCount(2);

  for (const i of [0, 1]) await page.getByTestId("import-source").nth(i).getByRole("button", { name: "Sync" }).click();
  await expect(page.getByTestId("import-source").nth(0)).toContainText("3 stories in Articles, 3 with a summary only");
  await expect(page.getByTestId("import-source").nth(1)).toContainText("9 stories in Articles");

  // one language is ticked to begin with; ticking both says why not, in plain words
  const run = page.getByTestId("run-edition");
  await expect(run.getByRole("checkbox").nth(0)).toBeChecked();
  await expect(run.getByRole("checkbox").nth(1)).not.toBeChecked();
  await run.getByRole("checkbox").nth(1).check();
  await run.getByRole("button", { name: "Run edition" }).click();
  await expect(run.getByRole("alert")).toContainText("different languages");
  await run.getByRole("checkbox").nth(1).uncheck();
  // the same button is on the Articles screen
  await page.getByRole("link", { name: "Articles" }).click();
  await page.getByTestId("run-edition").getByRole("button", { name: "Run edition" }).click();

  const detail = page.getByTestId("edition-detail");
  await expect(detail.getByTestId("page")).toHaveCount(2, { timeout: 10_000 });
  await expect(detail.getByTestId("import-note")).toContainText("3 chosen for the pages, 1 left out");
  await detail.getByRole("button", { name: "Make PDF" }).click();
  await detail.getByRole("link", { name: /E-paper preview|Open e-paper/ }).click({ timeout: 10_000 });
  await expect(page.getByTestId("preview-note")).toContainText("Private preview");
  await expect(page.getByTestId("preview-page")).toHaveText("Page 1 of 2");
  await page.getByTestId("zone").click();
  await expect(page.getByTestId("preview-story")).toContainText("Story on page 1");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByTestId("preview-page")).toHaveText("Page 2 of 2");
  await page.getByRole("link", { name: "Back to the edition" }).click();

  await detail.getByRole("button", { name: "Publish to readers" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("take the place of the 2026-12-03 demo edition");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(detail.getByTestId("reader-status")).toContainText("Ready to publish");
  await detail.getByRole("button", { name: "Publish to readers" }).click();
  await page.getByRole("button", { name: "Publish now" }).click();
  await expect(detail.getByTestId("reader-status")).toContainText("Live for readers");
});

test("import: ANI XML says there is no photo, takes an image base URL and shows the story in Articles", async ({ page }) => {
  await login(page, "editor");
  await page.getByRole("link", { name: "Sources" }).click();
  const file = (xml: string) => page.locator('input[type="file"]').setInputFiles({ name: "wire.xml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await file("<stories/>");
  await expect(page.getByTestId("import").getByRole("alert")).toHaveText("Unknown format. Supported: ContentXML/BlinkCMS, RSS/Atom, ANI XML.");
  await file("<articles/>");
  await expect(page.getByTestId("import")).toContainText("1 story will come in without a photo. No image base URL is set");
  const src = page.getByTestId("import-source");
  await expect(src).toContainText("ANI XML file");
  await expect(src).toContainText("No image base URL is set, so stories from this source come in without photos.");
  const field = src.getByLabel("Image base URL");
  await field.fill("http://localhost/p/");
  await src.getByRole("button", { name: "Save image base URL" }).click();
  await expect(src.getByRole("alert")).toContainText("private network");
  await field.fill("https://pictures.example/ani/");
  await src.getByRole("button", { name: "Save image base URL" }).click();
  await expect(src).toContainText('Saved. Press "Sync now" to add the photos.');
  await expect(src).not.toContainText("come in without photos");
  await expect(field).toHaveValue("https://pictures.example/ani/");
  await page.getByRole("link", { name: "Articles" }).click();
  const row = page.getByTestId("article").filter({ hasText: "Invented ferry story" });
  await expect(row).toContainText("no photo");
  await row.getByRole("button").first().click();
  await expect(row.getByTestId("photo-note")).toContainText("no image base URL");
  await expect(row.getByTestId("article-detail")).toContainText("New Delhi [India], December 3 (ANI):");
  await expect(row.getByTestId("article-detail")).toContainText("Second invented paragraph.");
  await expect(row.getByRole("link", { name: "Open the original story" })).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByRole("link", { name: "Sources" }).click();
  await expect(page.getByTestId("import-source")).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("import: a viewer is offered nothing to import, and a phone does not scroll sideways", async ({ page }) => {
  await login(page, "viewer");
  await page.getByRole("link", { name: "Sources" }).click();
  await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();
  await expect(page.getByTestId("import")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.setViewportSize({ width: 360, height: 780 });
  await login(page, "editor");
  await page.getByRole("link", { name: "Sources" }).click();
  await page.getByLabel("News feed address (RSS or Atom)").fill("https://x.example/a-very-long-feed-address-that-goes-on-and-on-and-on/rss.xml");
  await page.getByRole("button", { name: "Add feed" }).click();
  await expect(page.getByTestId("import-source")).toHaveCount(1);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(over).toBeLessThanOrEqual(0);
});
