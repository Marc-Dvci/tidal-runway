import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { resolve } from "node:path";

test("three members authorize a lock, a payday, and an unlock in the browser", async ({ page }) => {
  const appErrors = [];
  const capture = async (label) => {
    if (process.env.TIDAL_MEDIA_DIR) {
      await page.screenshot({ path: resolve(process.env.TIDAL_MEDIA_DIR, `${label}.png`) });
    }
  };
  page.on("pageerror", (error) => appErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Connect local fork" }).click();
  await expect(page.getByRole("heading", { name: "Plan a runway lock." })).toBeVisible({ timeout: 20_000 });
  const vote = async (photos = false) => {
    const approve = page.getByRole("button", { name: "Approve", exact: true });
    const execute = page.getByRole("button", { name: "Execute proposal" });
    const again = page.getByRole("button", { name: "Execute again" });
    await expect(execute).toBeDisabled({ timeout: 20_000 });
    if (photos) await capture("vote-0");
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    for (let i = 1; i <= 3; i++) {
      await approve.click();
      await expect(page.getByText(`${i} / 3`, { exact: true })).toBeVisible({ timeout: 12_000 });
      if (photos) await capture(`vote-${i}`);
    }
    await execute.click();
    await expect(execute).toHaveCount(0, { timeout: 25_000 });
    // A book that moves past the approved price refuses the fill; the same approved proposal runs again.
    for (let attempt = 1; await again.isVisible(); attempt += 1) {
      expect(attempt).toBeLessThan(4);
      await expect(
        page.getByText(/Phoenix refused (one fill|\d+ fills) outside the approved price/),
      ).toBeVisible();
      await again.click();
      await expect(page.getByRole("status")).toHaveCount(0, { timeout: 25_000 });
    }
    await expect(page.getByRole("alert")).toHaveCount(0);
  };
  // The flow test accepts more impact than the default so a thin live book still fills.
  await page.getByLabel("Maximum price impact (bps)").fill("25");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(page.getByRole("button", { name: "Propose lock" })).toBeEnabled({ timeout: 20_000 });
  await page.getByRole("button", { name: "Propose lock" }).click();
  await vote(true);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Phoenix position" })).toBeVisible();
  await page.getByText("Trading authority", { exact: true }).click();
  await page.getByLabel("Position authority").selectOption("4");
  await page.getByRole("button", { name: "Propose signer change" }).click();
  await vote();
  await expect(page.getByText(/Current signer: /)).toContainText(/…/);
  await page.getByLabel("Position authority").selectOption("-1");
  await page.getByRole("button", { name: "Propose signer change" }).click();
  await vote();
  await expect(page.getByText("Current signer: Squads vault.")).toBeVisible();
  await page.getByRole("button", { name: "Paydays", exact: true }).click();
  await page.getByRole("button", { name: "Propose next payday" }).click();
  await vote();
  await expect(page.getByRole("table").getByRole("row").nth(1)).toContainText("$");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Propose unlock" }).click();
  await vote();
  await expect(page.getByRole("button", { name: "Propose unlock" })).toHaveCount(0);
  await page.getByRole("button", { name: "Propose buffer release" }).click();
  await vote();
  expect(appErrors).toEqual([]);
});
