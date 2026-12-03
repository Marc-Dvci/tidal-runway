import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { PublicKey } from "@solana/web3.js";
import {
  PHOENIX_PROGRAM_ADDRESS,
  USDC_MINT_ADDRESS,
  decodeTrader,
  decodeTokenAccount,
  getPhoenixTraderTokenAccountAddress,
} from "@ellipsis-labs/rise";
import { account, connection, readData } from "../chain/fork.mjs";

const file =
  process.argv[2] ??
  `runs/${(await readdir("runs"))
    .filter((entry) => entry.endsWith(".json"))
    .sort()
    .at(-1)}`;
const run = JSON.parse(await readFile(file, "utf8"));
const vault = run.states.multisig.vault;
assert.equal(run.states.lock.authority, vault);
assert.equal(run.states.lock.positionAuthority, vault);
assert.equal(run.states.multisig.threshold, 3);
const expected = new Map(run.transactions.map((row) => [row.signature, row]));
assert.equal(expected.size, run.transactions.length);
let checkedPaydays = 0;
for (const [sig, receipt] of expected) {
  const actual = await connection.getTransaction(sig, {
    maxSupportedTransactionVersion: 0,
    commitment: "confirmed",
  });
  assert(actual?.meta, `Missing local receipt for ${receipt.label}`);
  assert.equal(actual.slot, receipt.slot);
  assert(isDeepStrictEqual(actual.meta.err, receipt.error));
  assert.deepEqual(actual.meta.logMessages, receipt.logs);
  const expectedPayday = Object.entries(run.actions).find(
    ([name, action]) => /^payday-\d+$/.test(name) && action.receipt.signature === sig,
  )?.[1];
  if (expectedPayday) {
    checkedPaydays += 1;
    const before = actual.meta.preTokenBalances?.find(
      (x) => x.owner === vault && x.mint === USDC_MINT_ADDRESS,
    );
    const after = actual.meta.postTokenBalances?.find(
      (x) => x.owner === vault && x.mint === USDC_MINT_ADDRESS,
    );
    assert(before && after, "Payday must credit the vault's USDC token account");
    const delta = Number(BigInt(after.uiTokenAmount.amount) - BigInt(before.uiTokenAmount.amount)) / 1e6;
    assert.equal(delta, expectedPayday.usdcToVault);
    assert(Math.abs(actual.blockTime - Date.parse(expectedPayday.scheduledAt) / 1000) <= 35);
  }
}
assert.equal(checkedPaydays, 2);
const ending = run.actions.releaseBuffer?.result ?? run.actions.unlock.result;
const trader = await account(run.states.lock.address);
assert.equal(trader.owner, PHOENIX_PROGRAM_ADDRESS);
const decoded = decodeTrader(readData(trader));
assert.equal(decoded.authority, vault);
assert.equal(decoded.nativeSolCollateral, BigInt(ending.nativeSolLamports));
assert.equal(decoded.state.quoteLotCollateral, BigInt(ending.quoteCollateral));
assert(decoded.positions.entries.every(({ value }) => value.baseLotPosition === 0n));
const vaultToken = await account(await getPhoenixTraderTokenAccountAddress(vault, USDC_MINT_ADDRESS));
assert.equal(decodeTokenAccount(readData(vaultToken)).amount, BigInt(ending.vaultUsdc));
assert.equal(BigInt(await connection.getBalance(new PublicKey(vault))), BigInt(ending.vaultSolLamports));
console.log(
  `Verified ${expected.size} local receipts, both vault USDC credits, and the final Phoenix and Squads balances.`,
);
