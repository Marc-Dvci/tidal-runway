import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@solana/web3.js";
import { createLocalChain, forkUrl } from "./fork.mjs";

test("receipt recovery preserves the signature and sends the transaction once", async () => {
  const payer = Keypair.generate();
  const evidence = { transactions: [] };
  const tracked = {};
  let submissions = 0;
  const transport = {
    rpcEndpoint: forkUrl,
    getLatestBlockhash: async () => ({
      blockhash: "11111111111111111111111111111111",
      lastValidBlockHeight: 10,
    }),
    sendRawTransaction: async () => {
      submissions++;
      throw new Error("RPC response interrupted after submission");
    },
    getTransaction: async (signature) => {
      assert.equal(signature, tracked.receipt.signature);
      return { meta: { err: null, logMessages: [] }, blockTime: 1, slot: 2 };
    },
  };
  const { send } = createLocalChain(evidence, transport);
  const submit = () => send("payday-1.execute", payer, [], [], [], false, tracked);
  await assert.rejects(submit(), /response interrupted/);
  const receipt = await submit();
  assert.equal(receipt.error, null);
  assert.deepEqual(evidence.transactions, [receipt]);
  assert.equal(submissions, 1);
});
