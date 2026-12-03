import assert from "node:assert/strict";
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
import { closeBound, planLock, shorterPlan, smallerPlan } from "../engine/planner.ts";
import { eligibleGainRelease } from "../engine/payday.ts";

const lamports = (sol) => BigInt(Math.round(sol * 1e9));
const usd = (quoteLots) => Number(quoteLots) / 1e6;
const starterUsdc = 2_000_000_000;
/** The median SOL balance (2,410.97) of the default vaults in data/census-2026-12-01.json. */
export const teamSol = 2_411;

export async function newDemo(evidence) {
  await local("surfnet_getStreamedAccounts");
  assert.equal(evidence.forkUrl, forkUrl);
  const chain = createLocalChain(evidence);
  const phoenix = await connectPhoenix();
  try {
    await phoenix.refresh({ date: evidence.startedAt });
    const members = Array.from({ length: 5 }, () => Keypair.generate());
    for (const member of members) await fund(member.publicKey, 20_000_000_000);
    const multisig = await chain.createMultisig(members, teamSol * 1e9);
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
        collateralRatio: 1,
        fundingBuffer: 500,
        impactBps: 10,
        startAt: new Date().toISOString(),
        ...overrides,
      };
      const { market, ...source } = await fetchMarket(requested.months);
      const input = {
        ...requested,
        vaultSol: ((await connection.getBalance(multisig.vaultPda)) - 100_000_000) / 1e9,
        vaultUsdc: usd(await vaultUsdc()),
      };
      const decision = planLock(input, market);
      const capacity =
        decision.status === "refused" &&
        ["spot-cap", "book-depth", "market-size", "vault-sol"].includes(decision.reason);
      const alternative = capacity ? smallerPlan(input, market) : null;
      const shorter = capacity ? shorterPlan(input, market) : null;
      return { input, market, source, decision, alternative, shorter };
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
    const open = async (planned, proposal) => {
      const slot = (proposal.priceSourceSlot ??= await phoenix.refresh({ newBook: true }));
      const receipt = await chain.execute(proposal);
      const result = await read("lock");
      assert.equal(result.baseLots, -BigInt(planned.decision.shortLots));
      assert.equal(result.nativeSolLamports, lamports(planned.decision.collateralSol));
      return {
        receipt,
        result,
        priceSourceSlot: slot,
        entryPrice: usd(result.virtualQuoteLots) / planned.decision.shortSol,
      };
    };
    // Buy-backs walk the current asks and stay within the plan's price tolerance above the mid.
    const buyBackLimit = async (lots, impactBps) => {
      const { market, asks } = await fetchMarket(1);
      const bound = closeBound(market, asks, lots, impactBps);
      if (!bound)
        throw new Error("The current ask book cannot buy back this slice within the plan's price tolerance.");
      return bound.limitPrice;
    };
    const proposePayday = async (payday, impactBps = 10) => {
      const closeLimit = await buyBackLimit(payday.closeLots, impactBps);
      const sale = await buildSpotSale(vault, lamports(payday.sellSol));
      const instructions = [
        await phoenix.order(vault, Side.Bid, payday.closeLots, closeLimit.toFixed(7)),
        phoenix.withdrawNative(vault, trader, lamports(payday.sellSol)),
        ...sale.instructions,
      ];
      const label = `payday-${payday.number}`;
      const proposal = await chain.propose(label, multisig, instructions, sale.lookupTables);
      return { label, proposal, sale: sale.quote, closeLimit };
    };
    const pay = async (payday, pending, travel) => {
      pending.prior ??= await read(`${pending.label}-before`);
      const prior = pending.prior;
      if (pending.priceSourceSlot === undefined) {
        for (const pool of pending.sale.pools) {
          await local("surfnet_resetAccount", [pool, { includeOwnedAccounts: false }]);
        }
        pending.priceSourceSlot = await phoenix.refresh({
          newBook: true,
          date: travel ? payday.scheduledAt : undefined,
        });
      }
      const receipt = await chain.execute(pending.proposal);
      const result = await read(pending.label);
      assert.equal(result.baseLots - prior.baseLots, BigInt(payday.closeLots));
      assert.equal(prior.nativeSolLamports - result.nativeSolLamports, lamports(payday.sellSol));
      const depositedUsdc = result.vaultUsdc - prior.vaultUsdc;
      assert(depositedUsdc >= pending.sale.minMicroUsdc, "Vault USDC credit missed the swap minimum");
      const realizedQuoteChange = result.quoteCollateral - prior.quoteCollateral;
      return {
        receipt,
        result,
        sale: pending.sale,
        priceSourceSlot: pending.priceSourceSlot,
        usdcToVault: usd(depositedUsdc),
        realizedQuoteChange: usd(realizedQuoteChange),
        netDeliveredUsd: usd(depositedUsdc + realizedQuoteChange),
        scheduledAt: payday.scheduledAt,
      };
    };
    const proposeUnlock = async (impactBps = 10) => {
      const prior = await read("unlock-before");
      const instructions = [];
      if (prior.baseLots < 0n) {
        const lots = Number(-prior.baseLots);
        const limit = await buyBackLimit(lots, impactBps);
        instructions.push(await phoenix.order(vault, Side.Bid, lots, limit.toFixed(7)));
      }
      if (prior.nativeSolLamports > 0n)
        instructions.push(phoenix.withdrawNative(vault, trader, prior.nativeSolLamports));
      assert(instructions.length, "The position and SOL collateral have already cleared.");
      return { prior, proposal: await chain.propose("unlock", multisig, instructions) };
    };
    const unlock = async (pending) => {
      const slot = (pending.priceSourceSlot ??= await phoenix.refresh({ newBook: true }));
      const receipt = await chain.execute(pending.proposal);
      const result = await read("unlock");
      assert.equal(result.baseLots, 0n);
      assert.equal(result.nativeSolLamports, 0n);
      assert.equal(result.vaultSolLamports - pending.prior.vaultSolLamports, pending.prior.nativeSolLamports);
      return { receipt, result, priceSourceSlot: slot };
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
