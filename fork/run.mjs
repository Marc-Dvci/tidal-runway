import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { forkUrl, stringify } from "../chain/fork.mjs";
import { newDemo } from "../chain/demo.mjs";

// Holding the position across real hours lets Phoenix's hourly funding accrue on the fork.
const holdMinutes = Number(process.env.BALLAST_HOLD_MINUTES ?? 0);
const evidence = {
  startedAt: new Date().toISOString(),
  forkUrl,
  holdMinutes,
  transactions: [],
  states: {},
  actions: {},
};
const approve = async (chain, proposal) => {
  for (let index = 0; index < proposal.threshold; index += 1) await chain.approve(proposal, index);
};
const hold = async (step) => {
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
  evidence.actions.lock = await demo.open(plan, lock);
  for (const payday of plan.decision.paydays.slice(0, 2)) {
    await hold(`payday ${payday.number}`);
    const pending = await demo.proposePayday(payday, plan.input.impactBps);
    await approve(chain, pending.proposal);
    evidence.actions[pending.label] = await demo.pay(payday, pending, true);
  }
  await hold("unlock");
  const pending = await demo.proposeUnlock(plan.input.impactBps);
  await approve(chain, pending.proposal);
  const closed = await demo.unlock(pending);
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
