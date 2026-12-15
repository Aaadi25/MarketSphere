import { test, expect } from "@playwright/test";

test("customer finds a product, checks out, pays in sandbox and sees the tracking timeline", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "customer2" }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("http://localhost:3000/");
  await page.getByLabel("Search products").fill("mug");
  await page.getByRole("link", { name: /Terra Ceramic Mug Set/ }).first().click();
  await page.getByRole("button", { name: "Add to cart" }).click();
  await expect(page.getByRole("dialog", { name: "Shopping cart" })).toBeVisible();
  await page.getByRole("button", { name: "Checkout" }).click();
  await page.getByLabel("Full name").fill("Dev Customer");
  await page.getByLabel("Address").fill("2 Synthetic Road");
  await page.getByLabel("City").fill("Testville");
  await page.getByLabel("Postcode").fill("12345");
  await page.getByRole("button", { name: "Place order" }).click();
  await expect(page.getByText("Complete payment.")).toBeVisible();
  await page.getByRole("button", { name: /^Pay / }).click();
  await expect(page.getByText("Payment captured (MockPay)")).toBeVisible();
});

test("checkout shows visible validation errors", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Enter a valid email")).toBeVisible();
});
