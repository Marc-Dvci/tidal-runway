import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { PublicKey } from "@solana/web3.js";
import { accounts, getVaultPda, PROGRAM_ID } from "@sqds/multisig";
import { USDC_MINT_ADDRESS } from "@ellipsis-labs/rise";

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
  const address = page.getByLabel("Squads multisig or vault address");
  await address.fill("invalid address");
  await page.getByRole("button", { name: "Read mainnet vault" }).click();
  await expect(page.getByRole("alert")).toHaveText("Enter a Squads v4 multisig or vault address.");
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
  await expect(page.locator("details[open]")).toContainText("$9,972.81");
  await page.reload();
  await expect(page.locator("details[open]")).toContainText("$9,972.81");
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
  // Half of the hedged SOL posted: twelve months fit one trader account; all of it posted, they do not.
  await page.getByLabel("Months").fill("12");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(page.getByRole("heading", { name: /in projected payroll/ })).toBeVisible();
  await expect(page.getByText(/^Top-up price$/)).toBeVisible();
  await page.getByLabel("Share of the hedged SOL posted").fill("1");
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
  await expect(page.getByText("$7,506.97", { exact: true })).toBeVisible();
  await expect(page.getByText("Short gain withdrawn to vault", { exact: true })).toBeVisible();
  await expect(page.locator("dd", { hasText: "$10,009.30" }).first()).toBeVisible();
  await page.getByLabel("Funding owed").selectOption("100");
  await expect(page.locator("dd", { hasText: "$100.00" })).toBeVisible();
  await expect(page.locator("dd", { hasText: "$10,009.30" }).first()).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Posted SOL returned" })).toBeVisible();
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

test("a census vault opens a runway plan from its own balances and payments", async ({ page }) => {
  // The census vault the README cites, read by its vault address through the committed vault index.
  const vault = new PublicKey("F51cE9o2HAZsfj1AFx1jhApGQg9Lj2dEboqF11sP1So8");
  const multisig = new PublicKey("2cwXeBnpsW2VDKHogpaNEUGA5rDG92gTiug1y4oz49PW");
  expect(getVaultPda({ multisigPda: multisig, index: 0 })[0].equals(vault)).toBe(true);
  const members = [1, 2, 3].map((seed) => new PublicKey(Buffer.alloc(32, seed)));
  const [config] = accounts.Multisig.fromArgs({
    createKey: members[0],
    configAuthority: PublicKey.default,
    threshold: 2,
    timeLock: 0,
    transactionIndex: 0,
    staleTransactionIndex: 0,
    rentCollector: null,
    bump: 0,
    members: members.map((key) => ({ key, permissions: { mask: 7 } })),
  }).serialize();
  const usdc = Buffer.alloc(165);
  new PublicKey(USDC_MINT_ADDRESS).toBuffer().copy(usdc, 0);
  vault.toBuffer().copy(usdc, 32);
  usdc.writeBigUInt64LE(125_517_976_210n, 64);
  usdc[108] = 1;
  const account = (owner, lamports, data) => ({
    owner: owner.toBase58(),
    lamports,
    rentEpoch: 0,
    executable: false,
    data: [data.toString("base64"), "base64"],
  });
  await page.route("https://solana-rpc.publicnode.com/**", async (route) => {
    const request = route.request().postDataJSON();
    expect(request.params[0].slice(0, 2)).toEqual([multisig.toBase58(), vault.toBase58()]);
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        jsonrpc: "2.0",
        id: request.id,
        result: {
          context: { slot: 1 },
          value: [
            account(PROGRAM_ID, 3_000_000, config),
            account(PublicKey.default, 2_025_169_883_172, Buffer.alloc(0)),
            account(new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"), 2_039_280, usdc),
            null,
          ],
        },
      },
    });
  });
  // The recorded market snapshot prices the plan, so the expected figures hold whatever the live book does.
  await page.route("https://perp-api.phoenix.trade/v1/view/orderbook/**", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Plan a real Squads vault" }).click();
  await expect(page.getByText("2 of 3", { exact: true })).toBeVisible();
  await expect(page.getByText("$125,517.98", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Stablecoins sent: Sep \$10,080\.00 · Oct \$10,080\.00 · Nov \$10,080\.00/),
  ).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole("button", { name: "Plan this vault's runway" }).click();
  await expect(page.getByLabel("Monthly payroll (USD)")).toHaveValue("10080");
  await expect(page.getByLabel("Months")).toHaveValue("18");
  await expect(
    page.getByText(/^18 months of dollar runway: 6 months locked from SOL, then 12 months/),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /in projected payroll/ })).toBeVisible();
  await expect(page.getByText("10 bps from the mid", { exact: true })).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByLabel("Months").fill("6");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(page.getByText("Vault USDC covers the requested payroll.")).toBeVisible();
  await expect(
    page.getByText(/pays 12 months of \$10,080\.00 and keeps the \$500\.00 funding buffer/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Extend the runway to 18 months" }).click();
  await expect(page.getByText(/^18 months of dollar runway/)).toBeVisible();
  // Posting half of the hedged SOL lets one trader account lock twelve months of this payroll.
  await page.getByLabel("Months").fill("24");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(
    page.getByText(/^24 months of dollar runway: 12 months locked from SOL, then 12 months/),
  ).toBeVisible();
  await expect(page.getByText(/The first paydays sell the [\d,.]+ SOL the vault keeps/)).toBeVisible();
  await page.getByLabel("Share of the hedged SOL posted").fill("1");
  await page.getByRole("button", { name: "Calculate lock" }).click();
  await expect(
    page.getByText("The requested deposit exceeds Phoenix's available SOL collateral capacity."),
  ).toBeVisible();
  await expect(page.getByText(/lock 6 months from SOL, for 18 months of runway/)).toBeVisible();
  await page.getByRole("button", { name: "Use 18 months" }).click();
  await expect(page.getByText(/^18 months of dollar runway/)).toBeVisible();
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page
    .getByLabel("Squads multisig or vault address")
    .fill("So11111111111111111111111111111111111111112");
  await page.route("https://solana-rpc.publicnode.com/**", (route) =>
    route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: {
        jsonrpc: "2.0",
        id: route.request().postDataJSON().id,
        result: { context: { slot: 1 }, value: [null, null, null, null] },
      },
    }),
  );
  await page.getByRole("button", { name: "Read mainnet vault" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "Squads shows the multisig address under Settings. Paste it here to read this vault.",
  );
});
