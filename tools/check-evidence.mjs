import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { PublicKey } from "@solana/web3.js";
import { getVaultPda } from "@sqds/multisig";
import { simulate, topUpWindows, windowSensitivity } from "./backtest.mjs";
import { paydayRelease } from "../engine/payday.ts";

const load = async (path) => JSON.parse(await readFile(path, "utf8"));
const history = await load("data/history.json");
const backtest = await load("data/backtest.json");
assert.deepEqual(simulate(history.rows), backtest);
assert.deepEqual(windowSensitivity(history.rows), await load("data/backtest-windows.json"));
assert.deepEqual(topUpWindows(history.rows), await load("data/topup-windows.json"));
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
  const { lock } = run.actions;
  const decision = run.plan.decision;
  assert.equal(run.states.lock.authority, run.states.multisig.vault);
  assert.equal(lock.result.baseLots, String(-decision.shortLots));
  // Each run ends with no position, no posted SOL and, after the buffer release, no quote balance.
  const steps = Object.entries(run.actions);
  const closing = (run.actions.releaseBuffer ? steps.at(-2) : steps.at(-1))[1];
  assert.equal(closing.result.baseLots, "0");
  assert.equal(closing.result.nativeSolLamports, "0");
  assert.equal(steps.at(-1)[1].result.quoteCollateral, "0");
  const paydays = steps.filter(([label]) => /^payday-\d+$/.test(label));
  assert(paydays.length >= 2);
  for (const [label, action] of paydays) {
    const number = Number(label.slice("payday-".length));
    const before = steps[steps.findIndex(([key]) => key === label) - 1][1];
    const paid = BigInt(action.result.vaultUsdc) - BigInt(before.result.vaultUsdc);
    const quote = BigInt(action.result.quoteCollateral) - BigInt(before.result.quoteCollateral);
    assert.equal(action.usdcToVault, Number(paid) / 1e6);
    assert.equal(action.netDeliveredUsd, Number(paid + quote) / 1e6);
    const settlement = BigInt(Math.round((action.settlementUsd ?? 0) * 1e6));
    assert(paid >= BigInt(action.sale.minMicroUsdc) + settlement && action.receipt.error === null);
    const closeLots = decision.paydays[number - 1].closeLots;
    assert.equal(BigInt(action.result.baseLots) - BigInt(before.result.baseLots), BigInt(closeLots));
    const released = BigInt(before.result.nativeSolLamports) - BigInt(action.result.nativeSolLamports);
    if (action.soldSol !== undefined) {
      // The payday sold its slice, and Phoenix returned only the posted SOL the rest of the short did not need.
      const lamports = (sol) => BigInt(Math.round(sol * 1e9));
      assert.equal(lamports(action.soldSol), BigInt(closeLots) * 10_000_000n);
      assert.equal(lamports(action.releasedSol), released);
      const expected = paydayRelease({
        postedLamports: BigInt(before.result.nativeSolLamports),
        closeLots,
        openLots: -Number(before.result.baseLots),
        lamportsPerLot: 10_000_000n,
      });
      assert.equal(released, expected);
      const vaultSol = BigInt(action.result.vaultSolLamports) - BigInt(before.result.vaultSolLamports);
      assert.equal(vaultSol, released - lamports(action.soldSol));
    }
    assert(run.transactions.some((tx) => tx.signature === action.receipt.signature));
    const release = run.actions[`${label}-release`];
    if (release) {
      const credited = BigInt(release.result.vaultUsdc) - BigInt(action.result.vaultUsdc);
      assert.equal(release.usdcToVault, Number(credited) / 1e6);
      assert(release.receipt.error === null);
    }
  }
  for (const [label, action] of steps.filter(([key]) => key.startsWith("top-up"))) {
    const before = steps[steps.findIndex(([key]) => key === label) - 1][1];
    const posted = BigInt(action.result.nativeSolLamports) - BigInt(before.result.nativeSolLamports);
    assert.equal(posted, BigInt(Math.round(action.postedSol * 1e9)));
    assert.equal(-BigInt(action.result.baseLots) * 10_000_000n, BigInt(action.result.nativeSolLamports));
  }
}
console.log("Verified the historical result, census totals, vault index and recorded fork balance deltas.");
