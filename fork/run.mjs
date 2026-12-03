import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { decodePerpAssetMap } from "@ellipsis-labs/rise";
import { forkUrl, mainnetUrl, rpc, stringify } from "../chain/fork.mjs";
import { newDemo } from "../chain/demo.mjs";
import { SOL } from "../chain/market.ts";

// BALLAST_HOLD=funding holds the position until Phoenix's next hourly funding interval starts on mainnet,
// so the refreshed accumulator settles real funding on each close. BALLAST_HOLD_MINUTES holds for a fixed time.
const holdForFunding = process.env.BALLAST_HOLD === "funding";
const holdMinutes = Number(process.env.BALLAST_HOLD_MINUTES ?? 0);
// A refused fill is retried every 20 seconds for up to 20 minutes on a refreshed book.
const retries = 60;
const evidence = {
  startedAt: new Date().toISOString(),
  forkUrl,
  hold: holdForFunding ? "funding-interval" : holdMinutes ? `${holdMinutes} minutes` : "none",
  transactions: [],
  states: {},
  actions: {},
};
const approve = async (chain, proposal) => {
  for (let index = 0; index < proposal.threshold; index += 1) await chain.approve(proposal, index);
};
const fundingInterval = async (perpAssetMap) => {
  const { value } = await rpc(mainnetUrl, "getMultipleAccounts", [[perpAssetMap], { encoding: "base64" }]);
  const map = decodePerpAssetMap(Buffer.from(value[0].data[0], "base64"));
  const { fundingAccumulator } = map.metadata.entries.find(({ key }) => key === SOL).value;
  return Number(fundingAccumulator.startIntervalTimestamp);
};
let interval;
const hold = async (demo, step) => {
  if (holdForFunding) {
    const address = demo.phoenix.exchange.perpAssetMap;
    console.log(`Holding the position until the next Phoenix funding interval before ${step}`);
    for (;;) {
      await delay(30_000);
      const next = await fundingInterval(address).catch(() => interval);
      if (next > interval) {
        interval = next;
        await delay(30_000);
        return;
      }
    }
  }
  if (!holdMinutes) return;
  console.log(`Holding the position for ${holdMinutes} minutes before ${step}`);
  await delay(holdMinutes * 60_000);
};
let demo;
try {
  demo = await newDemo(evidence);
  const { chain } = demo;
  const plan = await demo.plan();
  evidence.plan = plan;
  const lock = await demo.proposeLock(plan);
  await approve(chain, lock);
  evidence.actions.lock = await demo.open(plan, lock, retries);
  if (holdForFunding) interval = await fundingInterval(demo.phoenix.exchange.perpAssetMap);
  for (const payday of plan.decision.paydays.slice(0, 2)) {
    await hold(demo, `payday ${payday.number}`);
    const pending = await demo.proposePayday(payday, plan.input.impactBps);
    await approve(chain, pending.proposal);
    evidence.actions[pending.label] = await demo.pay(payday, pending, true, retries);
  }
  if (!holdForFunding) await hold(demo, "unlock");
  const pending = await demo.proposeUnlock(plan.input.impactBps);
  await approve(chain, pending.proposal);
  const closed = await demo.unlock(pending, retries);
  evidence.actions.unlock = closed;
  if (closed.result.quoteCollateral > 0n) {
    const proposal = await demo.sweep(closed.result.quoteCollateral);
    await approve(chain, proposal);
    const receipt = await chain.execute(proposal);
    evidence.actions.releaseBuffer = { receipt, result: await demo.read("release-buffer") };
  }
} catch (error) {
  evidence.failure = error.stack ?? String(error);
  console.error(error);
  process.exitCode = 1;
} finally {
  demo?.phoenix.dispose();
  const folder = evidence.failure ? ".ballast" : "runs";
  await mkdir(folder, { recursive: true });
  const file = `${folder}/${evidence.startedAt.replaceAll(":", "-")}-${evidence.transactions[0]?.slot ?? "setup"}.json`;
  await writeFile(file, `${stringify(evidence)}\n`);
  console.log("Evidence", file);
}
