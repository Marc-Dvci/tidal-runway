import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { PublicKey } from "@solana/web3.js";
import * as rise from "@ellipsis-labs/rise";
import * as squads from "@sqds/multisig";

const endpoint = "https://api.mainnet-beta.solana.com";
const root = resolve(process.env.BALLAST_SVM_FIXTURE ?? ".ballast/litesvm");
const loader = "BPFLoaderUpgradeab1e11111111111111111111111";
const clock = "SysvarC1ock11111111111111111111111111111111";
const restart = "SysvarLastRestartS1ot1111111111111111111111";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const json = (value) =>
  JSON.stringify(value, (_, field) => (typeof field === "bigint" ? field.toString() : field));

async function accounts(addresses) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [addresses, { commitment: "confirmed", encoding: "base64" }],
    }),
    signal: AbortSignal.timeout(35_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Fixture RPC HTTP ${response.status}`);
  const { result, error } = await response.json();
  assert(result && !error, JSON.stringify(error));
  assert.equal(result.value.length, addresses.length);
  return {
    slot: result.context.slot,
    rows: Object.fromEntries(addresses.map((address, i) => [address, result.value[i]])),
  };
}
const buf = (row) => Buffer.from(row.data[0], "base64");
await mkdir(root, { recursive: true });
const programIds = [rise.PHOENIX_PROGRAM_ADDRESS, squads.PROGRAM_ID.toBase58()];
const programAccounts = await accounts(programIds);
const versions = [];
for (const programId of programIds) {
  const row = programAccounts.rows[programId];
  assert(row?.executable && row.owner === loader);
  const header = buf(row);
  assert.equal(header.readUInt32LE(0), 2);
  const dataKey = new PublicKey(header.subarray(4, 36)).toBase58();
  const { rows } = await accounts([dataKey]);
  const data = rows[dataKey];
  assert(data && data.owner === loader);
  const bytes = buf(data);
  assert.equal(bytes.readUInt32LE(0), 3);
  const executable = bytes.subarray(45);
  assert.equal(executable.subarray(0, 4).toString("hex"), "7f454c46");
  await writeFile(resolve(root, `${programId}.so`), executable);
  versions.push({ programId, slot: bytes.readBigUInt64LE(4), sha256: hash(executable) });
}

const client = rise.createPhoenixClient({ exchangeMetadata: { stream: false } });
try {
  const { exchange, markets } = await client.exchange.ready();
  const market = markets.find(({ symbol }) => symbol === "SOL");
  assert(market);
  const config = squads.getProgramConfigPda({})[0].toBase58();
  const initial = await accounts([config]);
  const treasury = squads.accounts.ProgramConfig.deserialize(
    buf(initial.rows[config]),
  )[0].treasury.toBase58();
  const keys = [
    clock,
    restart,
    config,
    treasury,
    exchange.globalConfig,
    exchange.perpAssetMap,
    exchange.withdrawQueue,
    exchange.canonicalMint,
    exchange.globalVault,
    ...exchange.globalTraderIndex,
    ...exchange.activeTraderBuffer,
    market.marketPubkey,
    market.splinePubkey,
  ];
  const snapshot = await accounts([...new Set(keys)]);
  const fixture = { endpoint, ...snapshot, versions, exchange, market, clock, restart };
  await writeFile(resolve(root, "fixture.json"), json(fixture) + "\n");
  console.log("LiteSVM account snapshot", fixture.slot, versions);
} finally {
  client.dispose();
}
