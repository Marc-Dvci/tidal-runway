import { Connection, PublicKey } from "@solana/web3.js";
import * as squads from "@sqds/multisig";
import * as rise from "@ellipsis-labs/rise";
import { newDemo } from "../chain/demo.mjs";
import { forkUrl, stringify } from "../chain/fork.mjs";

let state;
let sending = false;

async function mainnetVault(address) {
  const multisig = new PublicKey(address);
  const [vault] = squads.getVaultPda({ multisigPda: multisig, index: 0 });
  const rpc = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
  const [traderAddress, tokenAddress] = await Promise.all([
    rise.getPhoenixTraderSubaccountAddress({
      authority: vault.toBase58(),
      traderPdaIndex: 0,
      subaccountIndex: 0,
    }),
    rise.getPhoenixTraderTokenAccountAddress(vault.toBase58(), rise.USDC_MINT_ADDRESS),
  ]);
  const [s, n, u, t] = await rpc.getMultipleAccountsInfo([
    multisig,
    vault,
    new PublicKey(tokenAddress),
    new PublicKey(traderAddress),
  ]);
  if (!s?.owner.equals(squads.PROGRAM_ID)) throw new Error("Enter a Squads v4 multisig address.");
  const [m] = squads.accounts.Multisig.deserialize(s.data);
  const trader = t?.owner.toBase58() === rise.PHOENIX_PROGRAM_ADDRESS ? rise.decodeTrader(t.data) : null;
  return {
    address: multisig.toBase58(),
    vault: vault.toBase58(),
    threshold: m.threshold,
    members: m.members.map(({ key }) => key.toBase58()),
    sol: (n?.lamports ?? 0) / 1e9,
    usdc: u ? Number(rise.decodeTokenAccount(u.data).amount) / 1e6 : 0,
    trader: trader
      ? { address: trader.key, authority: trader.authority, collateral: trader.nativeSolCollateral }
      : null,
  };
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
      res.end('{"error":"Use the local Ballast application."}');
      return;
    }
    let raw = "";
    for await (const chunk of req) {
      raw += chunk.toString();
      if (raw.length > 10_000) throw new Error("Request is too large.");
    }
    const body = JSON.parse(raw || "{}");
    if (path === "/inspect") {
      res.end(stringify(await mainnetVault(body.address)));
      return;
    }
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
          let proposal, prepared, payday;
          if (action === "lock" && !evidence.actions.lock && state.plan?.decision.status === "ready") {
            proposal = await demo.proposeLock(state.plan);
          } else if (action === "payday" && evidence.actions.lock && !evidence.actions.unlock) {
            payday = state.plan.decision.paydays.find((row) => !evidence.actions[`payday-${row.number}`]);
            if (!payday) throw new Error("All paydays have settled.");
            prepared = await demo.proposePayday(payday);
            proposal = prepared.proposal;
          } else if (action === "unlock" && evidence.actions.lock && !evidence.actions.unlock) {
            prepared = await demo.proposeUnlock();
            proposal = prepared.proposal;
          } else if (
            action === "release-buffer" &&
            evidence.actions.unlock?.result.quoteCollateral > 0n &&
            !evidence.actions.releaseBuffer
          ) {
            proposal = await demo.sweep(evidence.actions.unlock.result.quoteCollateral);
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
        } else if (path === "/execute") {
          const pending = state.pending;
          if (!pending || pending.approved.length < pending.proposal.threshold)
            throw new Error("Collect three approvals first.");
          try {
            if (pending.action === "lock")
              evidence.actions.lock = await demo.open(state.plan, pending.proposal);
            if (pending.action === "payday")
              evidence.actions[pending.prepared.label] = await demo.pay(
                pending.payday,
                pending.prepared,
                true,
              );
            if (pending.action === "unlock") evidence.actions.unlock = await demo.unlock(pending.prepared);
            if (pending.action === "delegate") {
              const receipt = await demo.chain.execute(pending.proposal);
              const result = await demo.read("delegate");
              if (
                !result.delegateSwapDisabled ||
                result.positionAuthority !== pending.prepared.positionAuthority
              ) {
                throw new Error("Phoenix delegate state did not match the proposal.");
              }
              evidence.actions[`delegate-${receipt.signature}`] = { receipt, result };
            }
            if (pending.action === "release-buffer") {
              const receipt = await demo.chain.execute(pending.proposal);
              evidence.actions.releaseBuffer = { receipt, result: await demo.read("release-buffer") };
            }
          } finally {
            state.pending = undefined;
          }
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
      ? "Phoenix could not fill the full order at the approved price. Build a new proposal from the current book."
      : message.includes("OracleMarkPriceUnavailable")
        ? "Phoenix rejected the order because the SOL price was stale. Recalculate with a fresh mark."
        : message.includes("SlippageToleranceExceeded")
          ? "The SOL swap moved outside its approved quote. Build a new payday proposal."
          : message.split("\n")[0];
    res.end(stringify({ error: summary, ...view() }));
  }
}
