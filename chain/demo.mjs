import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { Keypair } from "@solana/web3.js";
import {
  Side,
  USDC_MINT_ADDRESS,
  getPhoenixTraderTokenAccountAddress,
  decodeTokenAccount,
} from "@ellipsis-labs/rise";
import { createLocalChain, account, connection, forkUrl, fund, local, readData, toAddress } from "./fork.mjs";
import { buildSpotSale } from "./jupiter.mjs";
import { connectPhoenix } from "./phoenix.mjs";
import { fetchMarket } from "./market.ts";
import { closeBound, planRunway, shorterPlan, smallerPlan, usdcMonths } from "../engine/planner.ts";
import { eligibleGainRelease, paydayRelease, paydaySettlement } from "../engine/payday.ts";

const lamports = (sol) => BigInt(Math.round(sol * 1e9));
const usd = (quoteLots) => Number(quoteLots) / 1e6;
const starterUsdc = 2_000_000_000;
/** The median SOL balance (2,410.97) of the default vaults in data/census-2026-12-01.json. */
export const teamSol = 2_411;
/** The share of the hedged SOL the lock posts to Phoenix. The vault keeps the rest and sells it first. */
export const postedShare = 0.5;
/** SOL the vault keeps outside every plan for rent and token-account setup. */
const vaultReserve = 100_000_000n;

export async function newDemo(evidence) {
  await local("surfnet_getStreamedAccounts");
  assert.equal(evidence.forkUrl, forkUrl);
  const chain = createLocalChain(evidence);
  const phoenix = await connectPhoenix();
  try {
    await phoenix.refresh({ date: evidence.startedAt });
    const members = Array.from({ length: 5 }, () => Keypair.generate());
    const keeper = Keypair.generate();
    for (const signer of [...members, keeper]) await fund(signer.publicKey, 20_000_000_000);
    const multisig = await chain.createMultisig(members, teamSol * 1e9, keeper);
    const vault = toAddress(multisig.vaultPda);
    await local("surfnet_setTokenAccount", [vault, USDC_MINT_ADDRESS, { amount: starterUsdc }, null]);
    const trader = await phoenix.trader(vault);
    const usdcAta = await getPhoenixTraderTokenAccountAddress(vault, USDC_MINT_ADDRESS);
    const vaultUsdc = async () => decodeTokenAccount(readData(await account(usdcAta))).amount;
    const read = async (label) => {
      const state = await chain.traderState(label, trader);
      const position = phoenix.solPosition(state);
      return {
        baseLots: position?.baseLotPosition ?? 0n,
        virtualQuoteLots: position?.virtualQuoteLotPosition ?? 0n,
        accruedFundingQuoteLots: position?.accumulatedFundingForActivePosition ?? 0n,
        unsettledFundingQuoteLots: await phoenix.unsettledFunding(position),
        nativeSolLamports: state.nativeSolLamports,
        quoteCollateral: state.traderState.quoteLotCollateral,
        vaultUsdc: await vaultUsdc(),
        vaultSolLamports: BigInt(await connection.getBalance(multisig.vaultPda)),
        positionAuthority: state.positionAuthority,
        delegateSwapDisabled: state.disablePositionAuthoritySwap,
      };
    };
    const plan = async (overrides = {}) => {
      const requested = {
        monthlyBurn: 10_000,
        months: 6,
        collateralRatio: postedShare,
        fundingBuffer: 500,
        impactBps: 10,
        startAt: new Date().toISOString(),
        ...overrides,
      };
      const balances = {
        ...requested,
        vaultSol: Number(BigInt(await connection.getBalance(multisig.vaultPda)) - vaultReserve) / 1e9,
        vaultUsdc: usd(await vaultUsdc()),
      };
      // The vault's USDC pays the months it can; the lock and its funding windows cover the rest.
      const covered = Math.min(balances.months, usdcMonths(balances));
      const { market, ...source } = await fetchMarket(Math.max(1, balances.months - covered));
      const { usdcMonths: paidInUsdc, input, decision } = planRunway(balances, market);
      const capacity =
        decision.status === "refused" &&
        ["spot-cap", "book-depth", "market-size", "vault-sol"].includes(decision.reason);
      const alternative = capacity && !paidInUsdc ? smallerPlan(input, market) : null;
      const shorter = capacity ? shorterPlan(input, market) : null;
      return {
        input,
        market,
        source,
        decision,
        alternative,
        shorter,
        runway: { months: balances.months, usdcMonths: paidInUsdc },
      };
    };
    const proposeLock = async (planned) => {
      const { decision } = planned;
      assert.equal(decision.status, "ready", decision.message);
      const permission = await chain.grantLocalOnboarding(phoenix.exchange, multisig.vaultPda);
      const instructions = [
        ...(await phoenix.registration(vault, permission)),
        ...(decision.fundingBuffer
          ? await phoenix.depositQuote(vault, lamports(decision.fundingBuffer) / 1_000n)
          : []),
        ...(await phoenix.depositNative(vault, lamports(decision.collateralSol))),
        await phoenix.order(vault, Side.Ask, decision.shortLots, decision.limitPrice),
      ];
      return chain.propose("lock", multisig, instructions);
    };
    const open = async (planned, proposal, retries = 0) => {
      const refresh = async () => {
        proposal.priceSourceSlot = await phoenix.refresh({ newBook: true });
      };
      if (proposal.priceSourceSlot === undefined) await refresh();
      const receipt = await executeWithinBound(proposal, refresh, retries);
      const result = await read("lock");
      assert.equal(result.baseLots, -BigInt(planned.decision.shortLots));
      assert.equal(result.nativeSolLamports, lamports(planned.decision.collateralSol));
      return {
        receipt,
        result,
        priceSourceSlot: proposal.priceSourceSlot,
        entryPrice: usd(result.virtualQuoteLots) / planned.decision.shortSol,
      };
    };
    // Buy-backs walk the current asks and stay within the plan's price tolerance above the mid.
    const buyBackLimit = async (lots, impactBps) => {
      const { market, asks } = await fetchMarket(1);
      const bound = closeBound(market, asks, lots, impactBps);
      if (!bound)
        throw new Error("The current ask book cannot buy back this slice within the plan's price tolerance.");
      return { limit: bound.limitPrice, market };
    };
    // One proposal buys back the slice, sells the slice's SOL and settles the slice's PnL with the vault: it
    // withdraws the short's realized gain, or returns its realized loss to Phoenix from the larger sale. Phoenix
    // returns posted SOL only beyond what the rest of the short needs, so a lock that kept part of the hedged SOL
    // in the vault sells that SOL first. When the vault holds the slice outside Phoenix, the sale and settlement
    // run before the release, so Phoenix checks the release after the realized loss is back in the account.
    const proposePayday = async (payday, impactBps = 10) => {
      const label = `payday-${payday.number}`;
      const prior = await read(`${label}-before`);
      const { limit: closeLimit, market } = await buyBackLimit(payday.closeLots, impactBps);
      const openLots = Number(-prior.baseLots);
      const shortSol = openLots / 10 ** market.baseLotDecimals;
      const settlement = paydaySettlement({
        closeSol: payday.closeLots / 10 ** market.baseLotDecimals,
        entryPrice: usd(prior.virtualQuoteLots) / shortSol,
        closeLimit,
        takerFee: market.takerFee,
      });
      const release = paydayRelease({
        postedLamports: prior.nativeSolLamports,
        closeLots: payday.closeLots,
        openLots,
        lamportsPerLot: BigInt(10 ** (9 - market.baseLotDecimals)),
      });
      const soldLamports = lamports(payday.sellSol);
      const sale = await buildSpotSale(vault, soldLamports);
      const settle = [
        ...(settlement > 0n ? await phoenix.withdrawQuote(vault, settlement) : []),
        ...(settlement < 0n ? await phoenix.depositQuote(vault, -settlement) : []),
      ];
      const returned = release > 0n ? [phoenix.withdrawNative(vault, trader, release)] : [];
      const fromVault = prior.vaultSolLamports - vaultReserve >= soldLamports;
      const instructions = [
        await phoenix.order(vault, Side.Bid, payday.closeLots, closeLimit.toFixed(7)),
        ...(fromVault ? [] : returned),
        ...sale.instructions,
        ...settle,
        ...(fromVault ? returned : []),
      ];
      const proposal = await chain.propose(label, multisig, instructions, sale.lookupTables);
      return { label, proposal, sale: sale.quote, closeLimit, settlement, prior, release, soldLamports };
    };
    // Phoenix refuses an order that cannot fill inside the approved bound, and the proposal stays approved. Each
    // new attempt executes the same proposal on a refreshed book under its own label, so the approved bound still
    // applies and every refused attempt stays in the evidence. The app offers the next attempt after a refusal;
    // with retries, the recorded run makes it itself.
    const executeWithinBound = async (proposal, refresh, retries) => {
      for (let tries = 0; ; tries += 1) {
        const attempt = proposal.refusals ?? 0;
        const suffix = attempt ? `execute-${attempt + 1}` : "execute";
        if (attempt && !proposal.executions?.[suffix]?.receipt) await refresh();
        try {
          return await chain.execute(proposal, { suffix });
        } catch (error) {
          if (!String(error.message).includes("OrderIocMinimumNotMet")) throw error;
          proposal.refusals = attempt + 1;
          if (tries >= retries) throw error;
          await delay(20_000);
        }
      }
    };
    const pay = async (payday, pending, travel, retries = 0) => {
      pending.prior ??= await read(`${pending.label}-before`);
      const prior = pending.prior;
      const refresh = async () => {
        for (const pool of pending.sale.pools) {
          await local("surfnet_resetAccount", [pool, { includeOwnedAccounts: false }]);
        }
        pending.priceSourceSlot = await phoenix.refresh({
          newBook: true,
          date: travel ? payday.scheduledAt : undefined,
        });
      };
      if (pending.priceSourceSlot === undefined) await refresh();
      const receipt = await executeWithinBound(pending.proposal, refresh, retries);
      const result = await read(pending.label);
      assert.equal(result.baseLots - prior.baseLots, BigInt(payday.closeLots));
      assert.equal(prior.nativeSolLamports - result.nativeSolLamports, pending.release);
      assert.equal(result.vaultSolLamports - prior.vaultSolLamports, pending.release - pending.soldLamports);
      const depositedUsdc = result.vaultUsdc - prior.vaultUsdc;
      const settlement = pending.settlement ?? 0n;
      assert(
        depositedUsdc >= BigInt(pending.sale.minMicroUsdc) + settlement,
        "Vault USDC credit missed the swap minimum",
      );
      const realizedQuoteChange = result.quoteCollateral - prior.quoteCollateral;
      return {
        receipt,
        result,
        sale: pending.sale,
        priceSourceSlot: pending.priceSourceSlot,
        usdcToVault: usd(depositedUsdc),
        realizedQuoteChange: usd(realizedQuoteChange),
        settlementUsd: usd(settlement),
        netDeliveredUsd: usd(depositedUsdc + realizedQuoteChange),
        soldSol: Number(pending.soldLamports) / 1e9,
        releasedSol: Number(pending.release) / 1e9,
        scheduledAt: payday.scheduledAt,
      };
    };
    // A top-up posts the SOL the vault kept for the open short, so every open SOL is backed by posted SOL.
    const proposeTopUp = async () => {
      const count = Object.keys(evidence.actions).filter((name) => name.startsWith("top-up")).length;
      const label = `top-up-${count + 1}`;
      const prior = await read(`${label}-before`);
      const { market } = await fetchMarket(1);
      const openLamports = -prior.baseLots * BigInt(10 ** (9 - market.baseLotDecimals));
      const amount = openLamports - prior.nativeSolLamports;
      if (amount <= 0n) throw new Error("Posted SOL already backs the whole open short.");
      if (prior.vaultSolLamports - vaultReserve < amount)
        throw new Error("The vault holds less SOL than the top-up.");
      const proposal = await chain.propose(label, multisig, await phoenix.depositNative(vault, amount));
      return { label, prior, amount, proposal };
    };
    const topUp = async (pending) => {
      const receipt = await chain.execute(pending.proposal);
      const result = await read(pending.label);
      assert.equal(result.nativeSolLamports - pending.prior.nativeSolLamports, pending.amount);
      // Phoenix may grow the trader account for the deposit, and the vault pays that rent.
      const rent = pending.prior.vaultSolLamports - result.vaultSolLamports - pending.amount;
      assert(rent >= 0n && rent < 10_000_000n, "The top-up moved more SOL than it posted");
      return { receipt, result, postedSol: Number(pending.amount) / 1e9, rentSol: Number(rent) / 1e9 };
    };
    const proposeUnlock = async (impactBps = 10) => {
      const prior = await read("unlock-before");
      const instructions = [];
      if (prior.baseLots < 0n) {
        const lots = Number(-prior.baseLots);
        const { limit } = await buyBackLimit(lots, impactBps);
        instructions.push(await phoenix.order(vault, Side.Bid, lots, limit.toFixed(7)));
      }
      if (prior.nativeSolLamports > 0n)
        instructions.push(phoenix.withdrawNative(vault, trader, prior.nativeSolLamports));
      assert(instructions.length, "The position and SOL collateral have already cleared.");
      return { prior, proposal: await chain.propose("unlock", multisig, instructions) };
    };
    const unlock = async (pending, retries = 0) => {
      const refresh = async () => {
        pending.priceSourceSlot = await phoenix.refresh({ newBook: true });
      };
      if (pending.priceSourceSlot === undefined) await refresh();
      const receipt = await executeWithinBound(pending.proposal, refresh, retries);
      const result = await read("unlock");
      assert.equal(result.baseLots, 0n);
      assert.equal(result.nativeSolLamports, 0n);
      assert.equal(result.vaultSolLamports - pending.prior.vaultSolLamports, pending.prior.nativeSolLamports);
      return { receipt, result, priceSourceSlot: pending.priceSourceSlot };
    };
    const sweep = async (amount) => {
      assert(amount > 0n);
      const proposal = await chain.propose(
        "release-buffer",
        multisig,
        await phoenix.withdrawQuote(vault, amount),
      );
      return proposal;
    };
    const proposePaydayRelease = async (targetUsd, fundingBuffer, paydayLabel, payday) => {
      const prior = await read(`${paydayLabel}-release-before`);
      const micros = (value) => BigInt(Math.round(value * 1e6));
      const amount = eligibleGainRelease({
        collateral:
          prior.quoteCollateral +
          (prior.unsettledFundingQuoteLots < 0n ? prior.unsettledFundingQuoteLots : 0n),
        reserve: micros(fundingBuffer),
        gain: micros(payday.realizedQuoteChange),
        target: micros(targetUsd),
        credited: micros(payday.usdcToVault),
      });
      if (amount <= 0n) throw new Error("This payday has no payable gains above the funding buffer.");
      const label = `${paydayLabel}-release`;
      const proposal = await chain.propose(label, multisig, await phoenix.withdrawQuote(vault, amount));
      return { label, prior, amount, proposal };
    };
    const releasePayday = async (pending) => {
      const receipt = await chain.execute(pending.proposal);
      const result = await read(pending.label);
      const amount = result.vaultUsdc - pending.prior.vaultUsdc;
      return {
        receipt,
        result,
        requestedUsd: usd(pending.amount),
        usdcToVault: usd(amount),
        immediateCredit: amount > 0n,
      };
    };
    const proposeDelegate = async (delegateIndex) => {
      assert(
        Number.isInteger(delegateIndex) && delegateIndex >= -1 && delegateIndex < multisig.members.length,
      );
      const positionAuthority =
        delegateIndex === -1 ? vault : toAddress(multisig.members[delegateIndex].publicKey);
      const pending = await chain.propose(
        "delegate",
        multisig,
        await phoenix.delegate(vault, trader, positionAuthority),
      );
      return { positionAuthority, proposal: pending };
    };
    return {
      chain,
      phoenix,
      plan,
      proposeLock,
      open,
      proposePayday,
      pay,
      proposeTopUp,
      topUp,
      proposeUnlock,
      unlock,
      sweep,
      proposePaydayRelease,
      releasePayday,
      proposeDelegate,
      read,
      vault,
    };
  } catch (error) {
    phoenix.dispose();
    throw error;
  }
}
