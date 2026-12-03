import assert from "node:assert/strict";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { PublicKey } from "@solana/web3.js";

// Account existence comes from a current-state RPC; signatures and transactions need full history.
const endpoints = {
  accounts: "https://solana-rpc.publicnode.com",
  history: "https://api.mainnet-beta.solana.com",
};
const associatedTokenProgram = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const cache = ".ballast/payroll";
const census = JSON.parse(await readFile(process.argv[2] ?? "data/census-2026-12-01.json", "utf8"));
const months = ["2026-09", "2026-10", "2026-11"];
const from = Date.parse(`${months[0]}-01T00:00:00Z`) / 1000;
const through = Date.parse("2026-12-01T00:00:00Z") / 1000;
const perMonth = Number(process.env.PAYROLL_PER_MONTH ?? 20);
const parallel = 1;
const maxSignatures = 20_000;
const stablecoins = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "PYUSD",
  "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH": "USDG",
};
const stablecoinPrograms = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH": "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
};
const wrappedSol = "So11111111111111111111111111111111111111112";
const tokenPrograms = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];
const nextAt = { accounts: Date.now(), history: Date.now() };
const spacing = { accounts: 60, history: 300 };

async function rpc(method, params) {
  const lane = method === "getMultipleAccounts" ? "accounts" : "history";
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const requestAt = Math.max(Date.now(), nextAt[lane]);
    nextAt[lane] = requestAt + spacing[lane];
    await delay(Math.max(0, requestAt - Date.now()));
    try {
      const response = await fetch(endpoints[lane], {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(45_000),
        redirect: "error",
      });
      if (response.status === 429 || response.status >= 500) {
        const cooldown = Number(response.headers.get("retry-after") ?? 2 ** attempt) * 1000;
        console.error(`${method} HTTP ${response.status}, waiting ${cooldown} ms`);
        nextAt[lane] = Math.max(nextAt[lane], Date.now() + cooldown);
        continue;
      }
      if (!response.ok) throw new Error(`${method} HTTP ${response.status}`);
      const body = await response.json();
      if (body.error) throw new Error(`${method}: ${body.error.message}`);
      return body.result;
    } catch (error) {
      if (attempt === 7) throw error;
      await delay(800 * (attempt + 1));
    }
  }
  throw new Error(`RPC rate limit persisted for ${method}`);
}

/** The vault's associated stablecoin accounts that exist on mainnet. */
async function stableAccounts(vault) {
  const candidates = Object.entries(stablecoinPrograms).map(([mint, program]) => ({
    mint,
    pubkey: PublicKey.findProgramAddressSync(
      [new PublicKey(vault).toBuffer(), new PublicKey(program).toBuffer(), new PublicKey(mint).toBuffer()],
      associatedTokenProgram,
    )[0].toBase58(),
  }));
  const { value } = await rpc("getMultipleAccounts", [
    candidates.map(({ pubkey }) => pubkey),
    { encoding: "base64", dataSlice: { offset: 0, length: 0 }, commitment: "finalized" },
  ]);
  return candidates.filter((candidate, i) => {
    if (!value[i]) return false;
    assert(tokenPrograms.includes(value[i].owner));
    return true;
  });
}

async function signatures(address) {
  const found = [];
  let before;
  for (;;) {
    const page = await rpc("getSignaturesForAddress", [
      address,
      { limit: 1000, commitment: "finalized", ...(before ? { before } : {}) },
    ]);
    for (const row of page) {
      if (row.blockTime == null || row.blockTime >= through) continue;
      if (row.blockTime < from) return { found, truncated: false };
      if (row.err === null) found.push({ signature: row.signature, blockTime: row.blockTime });
      if (found.length >= maxSignatures) return { found, truncated: true };
    }
    if (page.length < 1000) return { found, truncated: false };
    before = page.at(-1).signature;
  }
}

const amount = (entry) => BigInt(entry.uiTokenAmount.amount);
const decimals = (entry) => entry.uiTokenAmount.decimals;

function effects(vault, transaction) {
  const { meta } = transaction;
  const keys = transaction.transaction.message.accountKeys.map((key) => key.pubkey ?? key);
  const index = keys.indexOf(vault);
  const lamports = index < 0 ? 0n : BigInt(meta.postBalances[index]) - BigInt(meta.preBalances[index]);
  const balances = new Map();
  for (const [sign, rows] of [
    [-1n, meta.preTokenBalances ?? []],
    [1n, meta.postTokenBalances ?? []],
  ]) {
    for (const row of rows) {
      const key = `${row.accountIndex}`;
      const entry = balances.get(key) ?? {
        owner: row.owner,
        mint: row.mint,
        decimals: decimals(row),
        delta: 0n,
      };
      entry.delta += sign * amount(row);
      balances.set(key, entry);
    }
  }
  const stable = {};
  let wrapped = 0n;
  const recipients = [];
  for (const { owner, mint, decimals: places, delta } of balances.values()) {
    if (owner === vault && stablecoins[mint])
      stable[mint] = (stable[mint] ?? 0) + Number(delta) / 10 ** places;
    if (owner === vault && mint === wrappedSol) wrapped += delta;
    if (owner !== vault && stablecoins[mint] && delta > 0n) recipients.push(owner);
  }
  const stableUsd = Object.values(stable).reduce((sum, value) => sum + value, 0);
  return { solDelta: Number(lamports + wrapped) / 1e9, stableUsd, recipients };
}

await mkdir(cache, { recursive: true });
await mkdir("data", { recursive: true });
const checkpointFile = `${cache}/vaults-${census.date}.jsonl`;
const done = new Map(
  (
    await readFile(checkpointFile, "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    })
  )
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map((row) => [row.vault, row]),
);

for (const [position, [vault, lamports]] of census.matches.entries()) {
  if (done.has(vault)) continue;
  const accounts = await stableAccounts(vault);
  const seen = new Map();
  let truncated = false;
  for (const { pubkey } of accounts) {
    const result = await signatures(pubkey);
    truncated ||= result.truncated;
    for (const row of result.found) seen.set(row.signature, row.blockTime);
  }
  const monthly = Object.fromEntries(
    months.map((month) => [
      month,
      { transactions: 0, read: 0, outflowUsd: 0, outflows: 0, recipients: [], soldSol: 0, soldForUsd: 0 },
    ]),
  );
  const byMonth = Object.fromEntries(months.map((month) => [month, []]));
  for (const entry of [...seen].sort((a, b) => a[1] - b[1]))
    byMonth[new Date(entry[1] * 1000).toISOString().slice(0, 7)]?.push(entry);
  const sample = months.flatMap((month) => {
    const list = byMonth[month];
    monthly[month].transactions = list.length;
    if (list.length <= perMonth) return list;
    return Array.from({ length: perMonth }, (_, i) => list[Math.floor((i * list.length) / perMonth)]);
  });
  const transactions = [];
  for (let start = 0; start < sample.length; start += parallel) {
    const batch = sample.slice(start, start + parallel);
    const results = await Promise.all(
      batch.map(([signature]) =>
        rpc("getTransaction", [
          signature,
          { encoding: "jsonParsed", commitment: "finalized", maxSupportedTransactionVersion: 1 },
        ]),
      ),
    );
    results.forEach((transaction, i) => {
      assert(transaction, `The RPC returned no transaction for ${batch[i][0]}`);
      transactions.push([transaction, batch[i][1]]);
    });
    if (transactions.length % 30 === 0) console.error(`  read ${transactions.length} of ${sample.length}`);
  }
  for (const [transaction, blockTime] of transactions) {
    if (transaction.meta.err !== null) continue;
    const { solDelta, stableUsd, recipients } = effects(vault, transaction);
    const bucket = monthly[new Date(blockTime * 1000).toISOString().slice(0, 7)];
    if (!bucket) continue;
    bucket.read += 1;
    if (stableUsd < -0.005) {
      bucket.outflowUsd += -stableUsd;
      bucket.outflows += 1;
      bucket.recipients.push(...recipients);
    }
    if (stableUsd > 0.005 && solDelta < -0.01) {
      bucket.soldSol += -solDelta;
      bucket.soldForUsd += stableUsd;
    }
  }
  for (const bucket of Object.values(monthly)) bucket.recipients = [...new Set(bucket.recipients)].sort();
  const row = {
    vault,
    lamports,
    stableAccounts: accounts,
    transactions: seen.size,
    truncated,
    monthly,
  };
  done.set(vault, row);
  await appendFile(checkpointFile, `${JSON.stringify(row)}\n`);
  console.log(`${position + 1}/${census.matches.length} ${vault} ${seen.size} transactions`);
}

const rows = census.matches.map(([vault]) => done.get(vault));
assert(rows.every(Boolean));
const paidEveryMonth = rows.filter((row) => months.every((month) => row.monthly[month].outflows > 0));
const paidAnyMonth = rows.filter((row) => months.some((month) => row.monthly[month].outflows > 0));
const soldSol = rows.filter((row) => months.some((month) => row.monthly[month].soldSol > 0));
const sum = (list, pick) =>
  list.reduce((total, row) => total + months.reduce((acc, m) => acc + pick(row.monthly[m]), 0), 0);
const payload = {
  census: census.date,
  endpoints,
  window: { from: months[0], through: months.at(-1) },
  stablecoins,
  transactionsReadPerVaultMonth: perMonth,
  vaults: rows.length,
  vaultsWithStableOutflowEveryMonth: paidEveryMonth.length,
  vaultsWithStableOutflowAnyMonth: paidAnyMonth.length,
  vaultsThatSoldSolForStablecoins: soldSol.length,
  stableOutflowUsd: sum(rows, (b) => b.outflowUsd),
  solSoldForStablecoins: sum(rows, (b) => b.soldSol),
  stablecoinsFromSolSales: sum(rows, (b) => b.soldForUsd),
  sampledVaults: rows.filter((row) => months.some((m) => row.monthly[m].read < row.monthly[m].transactions))
    .length,
  truncatedVaults: rows.filter((row) => row.truncated).length,
  rows,
};
await writeFile(`data/payroll-${census.date}.json`, `${JSON.stringify(payload, null, 1)}\n`);
console.log(
  Object.fromEntries(Object.entries(payload).filter(([key]) => !["rows", "stablecoins"].includes(key))),
);
