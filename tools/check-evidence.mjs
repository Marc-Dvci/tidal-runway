import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PublicKey } from "@solana/web3.js";
import { getVaultPda } from "@sqds/multisig";
import { simulate, windowSensitivity } from "./backtest.mjs";

const load = async (path) => JSON.parse(await readFile(path, "utf8"));
const history = await load("data/history.json");
const backtest = await load("data/backtest.json");
assert.deepEqual(simulate(history.rows), backtest);
assert.deepEqual(windowSensitivity(history.rows), await load("data/backtest-windows.json"));
for (let index = 1; index < history.rows.length; index += 1) {
  assert.equal(
    (Date.parse(history.rows[index].date) - Date.parse(history.rows[index - 1].date)) / 86_400_000,
    1,
  );
}
const censusFiles = (await readdir("data")).filter((file) => file.startsWith("census-"));
assert(censusFiles.length, "Census evidence is required");
for (const name of censusFiles) {
  const census = await load(`data/${name}`);
  assert.equal(census.eligibleVaults, census.matches.length);
  assert.equal(new Set(census.matches.map(([key]) => key)).size, census.eligibleVaults);
  assert(census.matches.every(([, amount]) => amount >= census.minLamports));
  assert.equal(
    census.totalLamports,
    census.matches.reduce((acc, [, value]) => acc + BigInt(value), 0n).toString(),
  );
  assert.equal(census.valuations.januaryHigh.usdPerSol, history.rows[0].high);
  for (const { usdPerSol, valueUsd } of Object.values(census.valuations)) {
    assert.equal(valueUsd, (Number(census.totalLamports) / 1e9) * usdPerSol);
  }
}
for (const name of (await readdir("data")).filter((file) => file.startsWith("payroll-"))) {
  const activity = await load(`data/${name}`);
  const census = await load(`data/census-${activity.census}.json`);
  const months = Object.keys(activity.rows[0].monthly);
  assert.deepEqual(
    activity.rows.map(({ vault, lamports }) => [vault, lamports]),
    census.matches,
  );
  const every = activity.rows.filter((row) => months.every((m) => row.monthly[m].outflows > 0));
  const any = activity.rows.filter((row) => months.some((m) => row.monthly[m].outflows > 0));
  const sold = activity.rows.filter((row) => months.some((m) => row.monthly[m].soldSol > 0));
  assert.equal(activity.vaultsWithStableOutflowEveryMonth, every.length);
  assert.equal(activity.vaultsWithStableOutflowAnyMonth, any.length);
  assert.equal(activity.vaultsThatSoldSolForStablecoins, sold.length);
  for (const row of activity.rows) {
    for (const bucket of Object.values(row.monthly)) {
      assert(bucket.read <= bucket.transactions && bucket.outflows <= bucket.read);
    }
  }
}
for (const name of (await readdir("data")).filter((file) => file.startsWith("vault-index-"))) {
  const index = await load(`data/${name}`);
  const census = await load(`data/census-${index.census}.json`);
  const activity = await load(`data/payroll-${index.census}.json`);
  assert.deepEqual(Object.keys(index.vaults).sort(), census.matches.map(([vault]) => vault).sort());
  for (const row of activity.rows) {
    const { multisig, stableOutflowUsd } = index.vaults[row.vault];
    assert.equal(getVaultPda({ multisigPda: new PublicKey(multisig), index: 0 })[0].toBase58(), row.vault);
    for (const month of index.months) assert.equal(stableOutflowUsd[month], row.monthly[month].outflowUsd);
  }
}
for (const name of (await readdir("runs")).filter((file) => file.endsWith(".json"))) {
  const run = await load(`runs/${name}`);
  const { lock, unlock, releaseBuffer } = run.actions;
  assert.equal(run.states.lock.authority, run.states.multisig.vault);
  assert.equal(lock.result.baseLots, String(-run.plan.decision.shortLots));
  assert.equal(unlock.result.baseLots, "0");
  assert.equal(unlock.result.nativeSolLamports, "0");
  assert.equal((releaseBuffer ?? unlock).result.quoteCollateral, "0");
  for (const index of [1, 2]) {
    const label = `payday-${index}`;
    const action = run.actions[label];
    const prior = run.actions[`payday-${index - 1}-release`] ?? run.actions[`payday-${index - 1}`];
    const before = index === 1 ? lock.result : prior.result;
    const paid = BigInt(action.result.vaultUsdc) - BigInt(before.vaultUsdc);
    const quote = BigInt(action.result.quoteCollateral) - BigInt(before.quoteCollateral);
    assert.equal(action.usdcToVault, Number(paid) / 1e6);
    assert.equal(action.netDeliveredUsd, Number(paid + quote) / 1e6);
    const settlement = BigInt(Math.round((action.settlementUsd ?? 0) * 1e6));
    assert(paid >= BigInt(action.sale.minMicroUsdc) + settlement && action.receipt.error === null);
    assert.equal(
      BigInt(action.result.baseLots) - BigInt(before.baseLots),
      BigInt(run.plan.decision.paydays[index - 1].closeLots),
    );
    assert(run.transactions.some((tx) => tx.signature === action.receipt.signature));
    const release = run.actions[`${label}-release`];
    if (release) {
      const credited = BigInt(release.result.vaultUsdc) - BigInt(action.result.vaultUsdc);
      assert.equal(release.usdcToVault, Number(credited) / 1e6);
      assert(release.receipt.error === null);
    }
  }
}
console.log("Verified the historical result, census totals, vault index and recorded fork balance deltas.");
