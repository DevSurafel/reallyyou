import { expect, test } from "@playwright/test";

test("a payment is released only for exactly what the contact approved", async ({ page, context }) => {
  await page.goto("/");
  await page.getByText("Make an invite").click();
  const [phone] = await Promise.all([context.waitForEvent("page"), page.locator("#phone").click()]);
  await expect(phone.locator("#safety")).toHaveText(/^\d{3} \d{3} \d{3}$/);
  const code = await phone.locator("#safety").innerText();
  await phone.getByText("Yes, the same").click();
  await page.getByLabel("Safety code shown").fill(code);
  await page.getByText("Confirm the code").click();

  const widget = page.locator("reallyyou-verify");
  const pay = page.getByText("Release the payment", { exact: true });
  await expect(pay).toBeDisabled();
  // The server refuses even when the page is bypassed.
  expect((await page.request.post("/api/orders/7/pay", { data: { verification: "made-up" } })).status()).toBe(403);
  expect((await page.request.post("/api/orders/7/pay", { headers: { "content-type": "text/plain" }, data: "{}" })).status()).toBe(415);

  await widget.getByText("Verify with ReallyYou").click();
  await expect(widget.getByRole("status")).toContainText("Asking Abel");
  await expect(phone.locator("#rows")).toContainText("Kebede T., account ending 0912");
  await phone.getByText("Yes, I approve").click();
  await expect(widget.getByRole("status")).toContainText("Abel confirmed this exact request");

  // The payee changes after the yes: the server must stop the payment.
  await page.getByText("Secretly change the payee").click();
  await expect(page.locator("#payee")).toContainText("Mallory");
  // The old green tick must not stand beside the new payee.
  await expect(widget.getByRole("status")).toHaveCount(0);
  await expect(pay).toBeDisabled();
  await page.getByText("Pay anyway, with the old yes").click();
  await expect(page.locator("#result")).toContainText("Stopped by the server");

  // A fresh check of the new payee shows the contact the change, and they refuse.
  await page.reload();
  await widget.getByText("Verify with ReallyYou").click();
  await expect(phone.locator("#rows")).toContainText("Mallory");
  await phone.getByText("No, I do NOT approve").click();
  await expect(widget.getByRole("status")).toContainText("Abel said no");
  await expect(pay).toBeDisabled();

  // Confirmed and unchanged: it goes through, once.
  await page.reload();
  await widget.getByText("Verify with ReallyYou").click();
  await phone.getByText("Yes, I approve").click();
  await pay.click();
  await expect(page.locator("#result")).toContainText("Paid");
  await pay.click();
  await expect(page.locator("#result")).toContainText("Stopped");
});
