import { newDemo } from "../chain/demo.mjs";
import { forkUrl, stringify } from "../chain/fork.mjs";

let state;
let sending = false;

/** The keeper executes a proposal once the members approve it. A refused fill leaves it approved for a retry. */
async function executePending() {
  const { demo, evidence, pending } = state;
  try {
    if (pending.action === "lock") evidence.actions.lock = await demo.open(state.plan, pending.proposal);
    if (pending.action === "payday")
      evidence.actions[pending.prepared.label] = await demo.pay(pending.payday, pending.prepared, true);
    if (pending.action === "top-up")
      evidence.actions[pending.prepared.label] = await demo.topUp(pending.prepared);
    if (pending.action === "unlock") evidence.actions.unlock = await demo.unlock(pending.prepared);
    if (pending.action === "payday-release")
      evidence.actions[pending.prepared.label] = await demo.releasePayday(pending.prepared);
    if (pending.action === "delegate") {
      const receipt = await demo.chain.execute(pending.proposal);
      const result = await demo.read("delegate");
      if (!result.delegateSwapDisabled || result.positionAuthority !== pending.prepared.positionAuthority) {
        throw new Error("Phoenix delegate state did not match the proposal.");
      }
      evidence.actions[`delegate-${receipt.signature}`] = { receipt, result };
    }
    if (pending.action === "release-buffer") {
      const receipt = await demo.chain.execute(pending.proposal);
      evidence.actions.releaseBuffer = { receipt, result: await demo.read("release-buffer") };
    }
    state.pending = undefined;
  } catch (error) {
    // A refused fill leaves the proposal approved, and the team can execute it again on a fresh book.
    if (!String(error.message).includes("OrderIocMinimumNotMet")) {
      const latest = Object.values(pending.proposal.executions ?? {}).at(-1);
      if (latest?.receipt?.error || latest?.expired) state.pending = undefined;
    }
    throw error;
  }
}

function view() {
  if (!state) return { available: true };
  const { evidence, pending, plan } = state;
  return {
    available: true,
    evidence,
    plan,
    pending: pending && {
      action: pending.action,
      approved: pending.approved,
      threshold: pending.proposal.threshold,
      recovering: Boolean(pending.proposal.executions?.execute?.receipt),
      amountUsd:
        pending.action === "payday-release" && pending.prepared?.amount !== undefined
          ? Number(pending.prepared.amount) / 1e6
          : undefined,
      transactionIndex: String(pending.proposal.transactionIndex),
      orderFloor: pending.action === "lock" ? plan.decision.limitPrice : undefined,
      closeLimit: pending.prepared?.closeLimit,
      minimumVaultUsd: pending.prepared?.sale ? Number(pending.prepared.sale.minMicroUsdc) / 1e6 : undefined,
      soldSol:
        pending.prepared?.soldLamports === undefined
          ? undefined
          : Number(pending.prepared.soldLamports) / 1e9,
      releasedSol:
        pending.prepared?.release === undefined ? undefined : Number(pending.prepared.release) / 1e9,
      postedSol:
        pending.action === "top-up" && pending.prepared ? Number(pending.prepared.amount) / 1e9 : undefined,
      toleranceBps: ["lock", "payday", "unlock"].includes(pending.action) ? plan?.input.impactBps : undefined,
      refusals: pending.proposal.refusals ?? 0,
    },
  };
}

export async function handleFork(req, res) {
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  res.setHeader("content-type", "application/json");
  res.setHeader("cache-control", "no-store");
  try {
    if (req.method === "GET" && path === "/") {
      res.end(stringify(view()));
      return;
    }
    const sameOrigin = [`http://${req.headers.host}`, `https://${req.headers.host}`].includes(
      req.headers.origin,
    );
    if (req.method !== "POST" || !sameOrigin) {
      res.statusCode = 403;
      res.end('{"error":"Use the local Tidal Runway application."}');
      return;
    }
    let raw = "";
    for await (const chunk of req) {
      raw += chunk.toString();
      if (raw.length > 10_000) throw new Error("Request is too large.");
    }
    const body = JSON.parse(raw || "{}");
    if (sending) throw new Error("Wait for the current fork action to finish.");
    sending = true;
    try {
      if (path === "/connect") {
        if (!state) {
          const evidence = {
            startedAt: new Date().toISOString(),
            forkUrl,
            transactions: [],
            states: {},
            actions: {},
          };
          state = { evidence, demo: await newDemo(evidence) };
        }
      } else {
        if (!state) throw new Error("Connect the fork demo team first.");
        const { demo, evidence } = state;
        if (path === "/plan") {
          if (state.pending || evidence.actions.lock)
            throw new Error("The existing lock has an open proposal or position.");
          const { monthlyBurn, months, collateralRatio, fundingBuffer, impactBps } = body;
          state.plan = await demo.plan({ monthlyBurn, months, collateralRatio, fundingBuffer, impactBps });
          evidence.plan = state.plan;
        } else if (path === "/propose") {
          if (state.pending) throw new Error("A proposal is awaiting execution.");
          const action = body.action;
          const ending = Object.values(evidence.actions).at(-1)?.result;
          let proposal, prepared, payday;
          if (action === "lock" && !evidence.actions.lock && state.plan?.decision.status === "ready") {
            proposal = await demo.proposeLock(state.plan);
          } else if (action === "payday" && evidence.actions.lock && !evidence.actions.unlock) {
            payday = state.plan.decision.paydays.find((row) => !evidence.actions[`payday-${row.number}`]);
            if (!payday) throw new Error("All paydays have settled.");
            prepared = await demo.proposePayday(payday, state.plan.input.impactBps);
            proposal = prepared.proposal;
          } else if (action === "top-up" && evidence.actions.lock && !evidence.actions.unlock) {
            prepared = await demo.proposeTopUp();
            proposal = prepared.proposal;
          } else if (action === "unlock" && evidence.actions.lock && !evidence.actions.unlock) {
            prepared = await demo.proposeUnlock(state.plan?.input.impactBps);
            proposal = prepared.proposal;
          } else if (action === "payday-release" && !evidence.actions.unlock) {
            const label = state.plan?.decision.paydays
              ?.map(({ number }) => `payday-${number}`)
              .findLast((key) => evidence.actions[key]);
            if (!label || evidence.actions[`${label}-release`])
              throw new Error("No payday release is available.");
            prepared = await demo.proposePaydayRelease(
              state.plan.input.monthlyBurn,
              state.plan.input.fundingBuffer,
              label,
              evidence.actions[label],
            );
            proposal = prepared.proposal;
          } else if (
            action === "release-buffer" &&
            ending?.baseLots === 0n &&
            ending.nativeSolLamports === 0n &&
            ending.quoteCollateral > 0n &&
            !evidence.actions.releaseBuffer
          ) {
            proposal = await demo.sweep(ending.quoteCollateral);
          } else if (action === "delegate" && evidence.actions.lock && !evidence.actions.unlock) {
            prepared = await demo.proposeDelegate(Number(body.member));
            proposal = prepared.proposal;
          } else {
            throw new Error("This action requires a ready lock and the corresponding account state.");
          }
          state.pending = { action, proposal, prepared, payday, approved: [] };
        } else if (path === "/approve") {
          const pending = state.pending;
          if (!pending) throw new Error("Create a proposal first.");
          const member = Number(body.member);
          if (!Number.isInteger(member) || member < 0 || member > 4 || pending.approved.includes(member)) {
            throw new Error("Choose a member who has not voted.");
          }
          await demo.chain.approve(pending.proposal, member);
          pending.approved.push(member);
          if (pending.approved.length === pending.proposal.threshold) await executePending();
        } else if (path === "/execute") {
          const pending = state.pending;
          if (!pending || pending.approved.length < pending.proposal.threshold)
            throw new Error("Collect three approvals first.");
          await executePending();
        } else {
          throw new Error("Unknown fork action.");
        }
      }
      res.end(stringify(view()));
    } finally {
      sending = false;
    }
  } catch (error) {
    res.statusCode = 400;
    const message = error.message;
    const summary = message.includes("OrderIocMinimumNotMet")
      ? "Phoenix could not fill the full order at the approved price. The proposal stays approved: execute it again on a fresh book."
      : message.includes("OracleMarkPriceUnavailable")
        ? "Phoenix rejected the order because the SOL price was stale. Recalculate with a fresh mark."
        : message.includes("SlippageToleranceExceeded")
          ? "The SOL swap moved outside its approved quote. Build a new payday proposal."
          : message.split("\n")[0];
    res.end(stringify({ error: summary, ...view() }));
  }
}
