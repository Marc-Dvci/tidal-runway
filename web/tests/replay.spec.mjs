import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PublicKey } from "@solana/web3.js";
import { accounts, getVaultPda, PROGRAM_ID } from "@sqds/multisig";

test("the replay reads a Squads vault without a wallet", async ({ page }) => {
  const member = new PublicKey("So11111111111111111111111111111111111111112");
  const multisig = new PublicKey("11B3cVBhBAryMehSmUwKr3ogJ13Dxy6CGPRjSZ6sS6s");
  const [vault] = getVaultPda({ multisigPda: multisig, index: 0 });
  const [config] = accounts.Multisig.fromArgs({
    createKey: member,
    configAuthority: PublicKey.default,
    threshold: 1,
    timeLock: 0,
    transactionIndex: 0,
    staleTransactionIndex: 0,
    rentCollector: null,
    bump: 0,
    members: [{ key: member, permissions: { mask: 7 } }],
  }).serialize();
  await page.route("https://solana-rpc.publicnode.com/**", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.method).toBe("getMultipleAccounts");
    expect(request.params[0].slice(0, 2)).toEqual([multisig.toBase58(), vault.toBase58()]);
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        jsonrpc: "2.0",
        id: request.id,
        result: {
          context: { slot: 1 },
          value: [
            {
              owner: PROGRAM_ID.toBase58(),
              lamports: 250_000,
              rentEpoch: 0,
              executable: false,
              data: [config.toString("base64"), "base64"],
            },
            {
              owner: PublicKey.default.toBase58(),
              lamports: 1_500_000_000,
              rentEpoch: 0,
              executable: false,
              data: ["", "base64"],
            },
            null,
            null,
          ],
        },
      },
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  const address = page.getByLabel("Squads multisig address");
  await address.fill("invalid address");
  await page.getByRole("button", { name: "Read mainnet vault" }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter a Squads v4 multisig address.");
  await address.fill(multisig.toBase58());
  await page.getByRole("button", { name: "Read mainnet vault" }).click();
  await expect(page.locator("dd[title]").filter({ hasText: vault.toBase58().slice(0, 7) })).toBeVisible();
  await expect(page.getByText("1 of 1", { exact: true })).toBeVisible();
  await expect(page.getByText("1.5", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Plan lock", exact: true }).click();
  await page.getByLabel("USDC funding buffer").fill("0");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(page.getByText("The vault needs more SOL for this lock.")).toBeVisible();
});

test("the verified replay exposes the chart, planner, paydays and receipts", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Runway at each SOL price" })).toBeVisible();
  await page.getByRole("button", { name: "Payday receipt", exact: true }).click();
  await expect(page.locator("details[open]")).toContainText("$9,970.77");
  await page.reload();
  await expect(page.locator("details[open]")).toContainText("$9,970.77");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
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
  await page.getByLabel("Months").fill("12");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(
    page.getByText("The requested deposit exceeds Phoenix's available SOL collateral capacity."),
  ).toBeVisible();
  await expect(page.getByText("Keep $10,000.00 per month and lock the next 6 months.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Use \$/ })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Use 6 months" }).click();
  await expect(page.getByRole("heading", { name: /in projected payroll/ })).toBeVisible();
  await page.getByLabel("Monthly payroll (USD)").fill("150000");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(page.getByText("The vault needs more SOL for this lock.")).toBeVisible();
  await page.getByRole("button", { name: /^Use \$/ }).click();
  await expect(page.getByRole("heading", { name: /in projected payroll/ })).toBeVisible();
  await expect(page.getByLabel("Months")).toHaveValue("6");
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Paydays", exact: true }).click();
  await expect(page.getByRole("heading", { name: "First payday price scenario" })).toBeVisible();
  await expect(page.getByText("$7,498.63", { exact: true })).toBeVisible();
  await expect(page.getByText("Short gain withdrawn to vault", { exact: true })).toBeVisible();
  await expect(page.locator("dd", { hasText: "$9,998.20" })).toBeVisible();
  await page.getByLabel("Funding owed").selectOption("100");
  await expect(page.locator("dd", { hasText: "$100.00" })).toBeVisible();
  await expect(page.locator("dd", { hasText: "$9,998.20" })).toBeVisible();
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(7);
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
