import assert from "node:assert/strict";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { USDC_MINT_ADDRESS } from "@ellipsis-labs/rise";
import { connection } from "./fork.mjs";

const wrappedSol = "So11111111111111111111111111111111111111112";
const routeProgram = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const setupPrograms = new Set([
  "11111111111111111111111111111111",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
]);

export async function buildSpotSale(vault, amountLamports) {
  const params = new URLSearchParams({
    inputMint: wrappedSol,
    outputMint: USDC_MINT_ADDRESS,
    amount: amountLamports.toString(),
    taker: vault,
    slippageBps: "30",
    maxAccounts: "20",
    dexes: "Whirlpool",
  });
  const endpoint = new URL(`https://api.jup.ag/swap/v2/build?${params}`);
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(15_000), redirect: "error" });
  if (!response.ok) throw new Error(`Jupiter returned HTTP ${response.status} for the spot sale`);
  const route = await response.json();
  assert.equal(route.inputMint, wrappedSol);
  assert.equal(route.outputMint, USDC_MINT_ADDRESS);
  assert.equal(BigInt(route.inAmount), amountLamports);
  assert.equal(route.swapMode, "ExactIn");
  assert.equal(route.swapInstruction.programId, routeProgram);
  assert(BigInt(route.otherAmountThreshold) > 0n && route.slippageBps <= 30, "Unbounded spot route");
  const setup = [...route.setupInstructions, route.cleanupInstruction].filter(Boolean);
  assert(
    setup.every(({ programId }) => setupPrograms.has(programId)),
    "Unexpected spot setup program",
  );
  assert(!route.otherInstructions?.length && !route.tipInstruction, "Unexpected additional spot instruction");
  const instructions = [...route.setupInstructions, route.swapInstruction, route.cleanupInstruction]
    .filter(Boolean)
    .map((ix) => {
      assert(
        ix.accounts.every(({ isSigner, pubkey }) => !isSigner || pubkey === vault),
        "Unexpected spot route signer",
      );
      return new TransactionInstruction({
        programId: new PublicKey(ix.programId),
        keys: ix.accounts.map(({ pubkey, isSigner, isWritable }) => ({
          pubkey: new PublicKey(pubkey),
          isSigner,
          isWritable,
        })),
        data: Buffer.from(ix.data, "base64"),
      });
    });
  const lookupTables = await Promise.all(
    Object.keys(route.addressesByLookupTableAddress ?? {}).map(async (key) => {
      const { value } = await connection.getAddressLookupTable(new PublicKey(key));
      assert(value?.isActive(), `Jupiter lookup table ${key} is unavailable on the fork`);
      return value;
    }),
  );
  return {
    instructions,
    lookupTables,
    quote: {
      route: route.routePlan.map((entry) => entry.swapInfo.label),
      pools: route.routePlan.map((entry) => entry.swapInfo.ammKey),
      inLamports: amountLamports,
      quoteMicroUsdc: BigInt(route.outAmount),
      minMicroUsdc: BigInt(route.otherAmountThreshold),
    },
  };
}
