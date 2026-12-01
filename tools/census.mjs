import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { PublicKey } from "@solana/web3.js";
import { getVaultPda, PROGRAM_ID } from "@sqds/multisig";

const endpoint = "https://api.mainnet-beta.solana.com";
const config = { commitment: "finalized", dataSlice: { offset: 0, length: 0 }, encoding: "base64" };
const cache = ".ballast/census";
const threshold = 1_000_000_000_000;
let nextAt = Date.now();

async function rpc(method, params) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const requestAt = Math.max(Date.now(), nextAt);
    nextAt = requestAt + 320;
    await delay(Math.max(0, requestAt - Date.now()));
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(45_000),
        redirect: "error",
      });
      if (response.status === 429 || response.status >= 500) {
        const cooldown = Number(response.headers.get("retry-after") ?? 2 ** attempt) * 1000;
        nextAt = Math.max(nextAt, Date.now() + cooldown);
        continue;
      }
      if (!response.ok) throw new Error(`${method} HTTP ${response.status}`);
      const body = await response.json();
      if (body.error) throw new Error(`${method}: ${body.error.message}`);
      return body.result;
    } catch (error) {
      if (attempt === 5 || error.message.includes("403") || error.message.includes("excluded")) throw error;
      await delay(500 * (attempt + 1));
    }
  }
  throw new Error(`RPC rate limit persisted for ${method}`);
}

await mkdir(cache, { recursive: true });
await mkdir("data", { recursive: true });
const censusDate = new Date().toISOString().slice(0, 10);
const vaultFile = `${cache}/vaults-${censusDate}.json`;
let discovery = await readFile(vaultFile, "utf8")
  .then(JSON.parse)
  .catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return null;
  });
if (!discovery) {
  const discriminator = createHash("sha256")
    .update("account:Multisig")
    .digest()
    .subarray(0, 8)
    .toString("base64");
  const result = await rpc("getProgramAccounts", [
    PROGRAM_ID.toBase58(),
    {
      ...config,
      withContext: true,
      filters: [{ memcmp: { offset: 0, bytes: discriminator, encoding: "base64" } }],
    },
  ]);
  const candidates = result.value.map(({ pubkey }) => pubkey).sort();
  assert(
    candidates.length > 10_000 && new Set(candidates).size === candidates.length,
    "Unexpected Squads discovery response",
  );
  discovery = { slot: result.context.slot, multisigs: candidates };
  await writeFile(vaultFile, JSON.stringify(discovery));
}
console.log("Squads v4 multisigs", discovery.multisigs.length, "at slot", discovery.slot);
const batchSize = 100;
const batchFile = `${cache}/balances-${discovery.slot}.jsonl`;
const checkpoint = await readFile(batchFile, "utf8").catch((error) => {
  if (error.code !== "ENOENT") throw error;
  return "";
});
const batches = new Map(
  checkpoint
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const row = JSON.parse(line);
      return [row.index, row];
    }),
);
const count = Math.ceil(discovery.multisigs.length / batchSize);
let nextBatch = 0;
let writing = Promise.resolve();
const worker = async () => {
  while (nextBatch < count) {
    const index = nextBatch++;
    if (batches.has(index)) continue;
    const addresses = discovery.multisigs
      .slice(index * batchSize, (index + 1) * batchSize)
      .map((multisig) => getVaultPda({ multisigPda: new PublicKey(multisig), index: 0 })[0].toBase58());
    const {
      context: { slot },
      value,
    } = await rpc("getMultipleAccounts", [addresses, { ...config, minContextSlot: discovery.slot }]);
    assert(value.length === addresses.length);
    const matches = value.flatMap((entry, i) =>
      entry && entry.lamports >= threshold ? [[addresses[i], entry.lamports]] : [],
    );
    const batch = { index, slot, matches };
    batches.set(index, batch);
    writing = writing.then(() => appendFile(batchFile, `${JSON.stringify(batch)}\n`));
    await writing;
    if (batches.size % 100 === 0) console.log(`Read ${batches.size} of ${count} vault batches`);
  }
};
await Promise.all(Array.from({ length: 4 }, worker));
const all = [...batches.values()];
assert.equal(all.length, count);
const eligible = all.flatMap(({ matches }) => matches).sort(([a], [b]) => a.localeCompare(b));
const totalLamports = eligible.reduce((sum, [, balance]) => sum + BigInt(balance), 0n);
const history = JSON.parse(await readFile("data/history.json", "utf8"));
const runName = (await readdir("runs"))
  .filter((name) => name.endsWith(".json"))
  .sort()
  .at(-1);
const run = JSON.parse(await readFile(`runs/${runName}`, "utf8"));
const totalSol = Number(totalLamports) / 1e9;
const high = history.rows[0];
const mark = run.plan.market.mark;
const payload = {
  date: censusDate,
  endpoint,
  discoverySlot: discovery.slot,
  balanceSlotRange: [Math.min(...all.map(({ slot }) => slot)), Math.max(...all.map(({ slot }) => slot))],
  defaultVaultIndex: 0,
  multisigs: discovery.multisigs.length,
  minLamports: threshold,
  eligibleVaults: eligible.length,
  totalLamports: totalLamports.toString(),
  valuations: {
    januaryHigh: {
      date: high.date,
      usdPerSol: high.high,
      valueUsd: totalSol * high.high,
      source: history.price,
    },
    phoenixMark: {
      capturedAt: run.startedAt,
      usdPerSol: mark,
      valueUsd: totalSol * mark,
      source: run.plan.source.source,
    },
  },
  matches: eligible,
};
await writeFile(`data/census-${censusDate}.json`, `${JSON.stringify(payload, null, 2)}\n`);
console.log(payload.eligibleVaults, "vaults", Number(totalLamports) / 1e9, "SOL");
