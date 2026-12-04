import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { decodePerpAssetMap } from "@ellipsis-labs/rise";
import { forkUrl, mainnetUrl, rpc, stringify } from "../chain/fork.mjs";
import { newDemo } from "../chain/demo.mjs";
import { SOL } from "../chain/market.ts";

// TIDAL_HOLD=funding holds the position until Phoenix's next hourly funding interval starts on mainnet,
// so the refreshed accumulator settles real funding on each close. TIDAL_HOLD_MINUTES holds for a fixed time.
const holdForFunding = process.env.TIDAL_HOLD === "funding";
const holdMinutes = Number(process.env.TIDAL_HOLD_MINUTES ?? 0);
// TIDAL_RATIO sets the share of the hedged SOL posted to Phoenix, TIDAL_PAYDAYS how many paydays the run executes
// before it unlocks what is left, and TIDAL_TOPUP_AFTER the payday after which a vote posts the SOL the vault kept.
const collateralRatio = Number(process.env.TIDAL_RATIO ?? 0.5);
const paydayCount = Number(process.env.TIDAL_PAYDAYS ?? 6);
const topUpAfter = Number(process.env.TIDAL_TOPUP_AFTER ?? 0);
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
  const plan = await demo.plan({ collateralRatio });
  evidence.plan = plan;
  const lock = await demo.proposeLock(plan);
  await approve(chain, lock);
  evidence.actions.lock = await demo.open(plan, lock, retries);
  if (holdForFunding) interval = await fundingInterval(demo.phoenix.exchange.perpAssetMap);
  // The keeper proposes each payday on its date and executes it once three members approve.
  for (const payday of plan.decision.paydays.slice(0, paydayCount)) {
    await hold(demo, `payday ${payday.number}`);
    const pending = await demo.proposePayday(payday, plan.input.impactBps);
    await approve(chain, pending.proposal);
    evidence.actions[pending.label] = await demo.pay(payday, pending, true, retries);
    if (payday.number === topUpAfter) {
      const top = await demo.proposeTopUp();
      await approve(chain, top.proposal);
      evidence.actions[top.label] = await demo.topUp(top);
    }
  }
  let closed = Object.values(evidence.actions).at(-1);
  if (closed.result.baseLots !== 0n || closed.result.nativeSolLamports !== 0n) {
    if (!holdForFunding) await hold(demo, "unlock");
    const pending = await demo.proposeUnlock(plan.input.impactBps);
    await approve(chain, pending.proposal);
    closed = await demo.unlock(pending, retries);
    evidence.actions.unlock = closed;
  }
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
  const folder = evidence.failure ? ".tidal" : "runs";
  await mkdir(folder, { recursive: true });
  const file = `${folder}/${evidence.startedAt.replaceAll(":", "-")}-${evidence.transactions[0]?.slot ?? "setup"}.json`;
  await writeFile(file, `${stringify(evidence)}\n`);
  console.log("Evidence", file);
}
