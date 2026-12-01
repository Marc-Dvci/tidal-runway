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
import { planLock } from "../engine/planner.ts";

const lamports = (sol) => BigInt(Math.round(sol * 1e9));
const usd = (quoteLots) => Number(quoteLots) / 1e6;
const starterUsdc = 2_000_000_000;

export async function newDemo(evidence) {
  await local("surfnet_getStreamedAccounts");
  assert.equal(evidence.forkUrl, forkUrl);
  const chain = createLocalChain(evidence);
  const phoenix = await connectPhoenix();
  try {
    await phoenix.refresh({ date: evidence.startedAt });
    const members = Array.from({ length: 5 }, () => Keypair.generate());
    for (const member of members) await fund(member.publicKey, 20_000_000_000);
    const multisig = await chain.createMultisig(members, 100_000 * 1e9);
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
        nativeSolLamports: state.nativeSolLamports,
        quoteCollateral: state.traderState.quoteLotCollateral,
        vaultUsdc: await vaultUsdc(),
        vaultSolLamports: BigInt(await connection.getBalance(multisig.vaultPda)),
        positionAuthority: state.positionAuthority,
        delegateSwapDisabled: state.disablePositionAuthoritySwap,
      };
    };
    const plan = async (overrides = {}) => {
      const { market, ...source } = await fetchMarket(overrides.months ?? 12);
      const input = {
        monthlyBurn: 5_000,
        months: 12,
        collateralRatio: 1,
        fundingBuffer: 300,
        impactBps: 10,
        startAt: new Date().toISOString(),
        ...overrides,
        vaultSol: ((await connection.getBalance(multisig.vaultPda)) - 100_000_000) / 1e9,
        vaultUsdc: usd(await vaultUsdc()),
      };
      return { input, market, source, decision: planLock(input, market) };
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
      const slot = await phoenix.refresh({ newBook: true });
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
    const proposePayday = async (payday) => {
      const { market } = await fetchMarket(1);
      const closeLimit = market.mid * 1.005;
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
      const prior = await read(`${pending.label}-before`);
      for (const pool of pending.sale.pools) {
        await local("surfnet_resetAccount", [pool, { includeOwnedAccounts: false }]);
      }
      const slot = await phoenix.refresh({ newBook: true, date: travel ? payday.scheduledAt : undefined });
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
        priceSourceSlot: slot,
        usdcToVault: usd(depositedUsdc),
        realizedQuoteChange: usd(realizedQuoteChange),
        netDeliveredUsd: usd(depositedUsdc + realizedQuoteChange),
        scheduledAt: payday.scheduledAt,
      };
    };
    const proposeUnlock = async () => {
      const prior = await read("unlock-before");
      const { market } = await fetchMarket(1);
      const instructions = [
        await phoenix.order(vault, Side.Bid, Number(-prior.baseLots), (market.mid * 1.005).toFixed(7)),
        phoenix.withdrawNative(vault, trader, prior.nativeSolLamports),
      ];
      return { prior, proposal: await chain.propose("unlock", multisig, instructions) };
    };
    const unlock = async (pending) => {
      const slot = await phoenix.refresh();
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
      proposeDelegate,
      read,
      vault,
    };
  } catch (error) {
    phoenix.dispose();
    throw error;
  }
}
