import { expect, test } from "@playwright/test";

test("landing page shows sign up call to action", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Create an account" }).first()).toBeVisible();
});
