import { expect, test, type Page } from "@playwright/test";

// the old look says "Auto-plan"; the Forme look (templates/ui.json) calls the same action "Run edition"
const PLAN = /Auto-plan|Run edition/;
const MOCK = "http://127.0.0.1:8171";
const ADMIN = "/admin/";

test.beforeEach(async ({ request }) => { await request.get(`${MOCK}/__reset`); });

async function editionWithPages(page: Page, date: string) {
  await page.goto(ADMIN);
  await page.getByLabel("Email").fill("editor@desk.test");
  await page.getByLabel("Password").fill("editor-pass-123");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("link", { name: "Editions" }).click();
  await page.getByLabel("Date of the edition").fill(date);
  await page.getByRole("button", { name: "Create edition" }).click();
  const detail = page.getByTestId("edition-detail");
  await detail.getByRole("button", { name: PLAN }).click();
  await expect(detail.getByTestId("page").first()).toBeVisible({ timeout: 15_000 });
  return detail;
}

test("print PDF: an editor makes it with progress, then gets three files labelled press-ready", async ({ page }) => {
  const detail = await editionWithPages(page, "2026-12-03");
  const print = detail.getByTestId("print-exports");
  await expect(print.getByRole("button", { name: "Print PDF (preflight pending)" })).toBeVisible();
  await expect(print.getByRole("button", { name: "Per-page PDFs (zip)" })).toBeVisible();
  await print.getByRole("button", { name: "Preflight report" }).click();
  await expect(print.getByTestId("print-progress")).toContainText("Checking every page (preflight) (56%)", { timeout: 15_000 });
  await expect(print.getByRole("link", { name: "Print PDF (press-ready)" })).toBeVisible({ timeout: 15_000 });
  await expect(print.getByRole("link", { name: "Per-page PDFs (zip)" })).toHaveAttribute("href", /part=pages$/);
  await expect(print.getByRole("link", { name: "Preflight report" })).toHaveAttribute("href", /part=report$/);
  await expect(print.getByTestId("print-verdict")).toContainText("Preflight passed on every page. Most ink 206.3%. Lowest photo 200 ppi.");
});

test("print PDF that fails the preflight is never called press-ready, still downloads and says why", async ({ page }) => {
  const detail = await editionWithPages(page, "2026-12-29");
  const print = detail.getByTestId("print-exports");
  await print.getByRole("button", { name: "Print PDF (preflight pending)" }).click();
  await expect(print.getByRole("link", { name: "Print PDF (preflight pending)" })).toBeVisible({ timeout: 15_000 });
  await expect(print).not.toContainText("press-ready");
  await expect(print).toContainText("Total ink within limit");
});
