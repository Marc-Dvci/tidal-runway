// Writes data/vault-index-<date>.json: for each census vault, its Squads multisig and the stablecoins it sent in
// each scanned month. The app reads a census vault from its vault address and starts the plan from those payments.
// Inputs: the census discovery cache (.tidal/census/vaults-<date>.json, written by tools/census.mjs), the census
// and the payment scan. No RPC.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { PublicKey } from "@solana/web3.js";
import { getVaultPda } from "@sqds/multisig";

const date = process.argv[2] ?? "2026-12-01";
const load = async (path) => JSON.parse(await readFile(path, "utf8"));
const census = await load(`data/census-${date}.json`);
const payments = await load(`data/payroll-${date}.json`);
const { multisigs } = await load(`.tidal/census/vaults-${date}.json`);
const wanted = new Set(census.matches.map(([vault]) => vault));
const multisigOf = new Map();
for (const multisig of multisigs) {
  const vault = getVaultPda({ multisigPda: new PublicKey(multisig), index: 0 })[0].toBase58();
  if (wanted.has(vault)) multisigOf.set(vault, multisig);
}
assert.equal(multisigOf.size, wanted.size, "Every census vault needs its multisig");
const months = Object.keys(payments.rows[0].monthly);
const vaults = Object.fromEntries(
  payments.rows.map(({ vault, monthly }) => [
    vault,
    {
      multisig: multisigOf.get(vault),
      stableOutflowUsd: Object.fromEntries(months.map((month) => [month, monthly[month].outflowUsd])),
    },
  ]),
);
await writeFile(
  `data/vault-index-${date}.json`,
  `${JSON.stringify({ census: date, months, vaults }, null, 1)}\n`,
);
console.log(`Indexed ${multisigOf.size} census vaults over ${months.join(", ")}`);
