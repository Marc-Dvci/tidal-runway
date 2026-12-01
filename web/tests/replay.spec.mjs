import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("the verified replay exposes the chart, planner, paydays and receipts", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Runway at each SOL price" })).toBeVisible();
  await page.getByRole("slider", { name: /SOL price/ }).press("ArrowLeft");
  await page.getByRole("button", { name: "Use mark" }).click();
  await page.getByRole("button", { name: "payday 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "payday 1", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connect a treasury." })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Open recorded demo" }).click();
  await page.getByRole("button", { name: "Plan lock", exact: true }).click();
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(page.getByRole("heading", { name: /in projected payroll/ })).toBeVisible();
  await page.getByLabel("Monthly payroll (USD)").fill("150000");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(
    page.getByText("The requested deposit exceeds Phoenix's available SOL collateral capacity."),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Paydays", exact: true }).click();
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(13);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Verify", exact: true }).click();
  await page.getByText("lock execute", { exact: true }).click();
  await expect(
    page.getByText("Instruction: VaultTransactionExecute", { exact: false }).first(),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Runway at each SOL price" })).toBeVisible();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(errors).toEqual([]);
});
