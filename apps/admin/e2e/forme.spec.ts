import { expect, test, type Page } from "@playwright/test";

// The Forme look only (templates/ui.json on, or FORME_UI=1 at build). With the old look these are skipped.
const MOCK = "http://127.0.0.1:8171";
test.beforeEach(async ({ page, request }) => {
  await request.get(`${MOCK}/__reset`);
  await page.goto("/admin/");
  test.skip(!(await page.locator("html.forme").count()), "the Forme look is switched off in this build");
});

async function login(page: Page, who: "owner" | "editor") {
  await page.getByLabel("Email").fill(`${who}@desk.test`);
  await page.getByLabel("Password").fill(`${who}-pass-123`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByTestId("role")).toHaveText(who);
}

test("flatplan: click selects, panels and status line follow, list view, double-click opens the editor", async ({ page }) => {
  await expect(page.getByLabel(/^Paper/)).toBeHidden(); // behind "More options"
  await login(page, "editor");
  await expect(page.getByTestId("brand")).toHaveText("Forme");
  await page.getByLabel("Date of the edition").fill("2026-12-03");
  await page.getByRole("button", { name: "Create edition" }).click();
  await page.getByRole("button", { name: "Run edition" }).click();
  const pages = page.getByTestId("page");
  await expect(pages).toHaveCount(4, { timeout: 15_000 });
  await expect(pages.nth(2).getByTestId("page-problem")).toContainText("over");
  await pages.nth(1).click();
  await expect(pages.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("panel-stories")).toContainText("Stories on page 2");
  await page.getByRole("button", { name: "Auto-fit page" }).click();
  await expect(page.getByText("Fitting page 2.")).toBeVisible();
  await expect(page.getByTestId("status-line")).toContainText("1 page overset");
  await page.getByRole("button", { name: "List" }).click();
  await expect(page.getByRole("table", { name: "Pages" }).getByTestId("page")).toHaveCount(4);
  await page.getByRole("button", { name: "Flatplan" }).click();
  await pages.nth(1).dblclick();
  await expect(page).toHaveURL(/\/\?edition=e1&page=e1-p2$/);
});

test("the /design page is for owners only", async ({ page }) => {
  await login(page, "owner");
  await page.goto("/admin/#/design");
  await expect(page.getByTestId("design-message")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await login(page, "editor");
  await page.goto("/admin/#/design");
  await expect(page.getByTestId("design-message")).toHaveCount(0);
});
