import { expect, test } from "@playwright/test";

test("problems are explained, never shown as 'undefined'", async ({ page }) => {
  await page.route("**/api/contact/invite", (r) => r.fulfill({ status: 502, json: { error: "The relay is not answering." } }));
  await page.goto("/");
  await page.getByText("Make an invite").click();
  await expect(page.getByRole("alert")).toHaveText("The relay is not answering.");
  await expect(page.locator("#phone")).toBeHidden();
  await page.goto("/phone#undefined");
  await expect(page.locator("#title")).toContainText("This invite does not work");
});
