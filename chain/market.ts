import assert from "node:assert/strict";
import {
  PHOENIX_PROGRAM_ADDRESS,
  createPhoenixClient,
  decodeGlobalConfiguration,
  decodePerpAssetMap,
} from "@ellipsis-labs/rise";
import { Connection, PublicKey } from "@solana/web3.js";
import { fundingReturns } from "../engine/funding.ts";
import type { MarketParameters } from "../engine/planner.ts";

const publicRpc = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
export const phoenixApi = "https://perp-api.phoenix.trade";
export const SOL = "SOL";

export async function fetchMarket(months: number) {
  const client = createPhoenixClient({
    apiUrl: phoenixApi,
    exchangeMetadata: { stream: false },
  });
  try {
    const now = Date.now();
    const week = 7 * 86_400_000;
    const funding = client.api.funding();
    const [snapshot, stats, book, fundingWindows] = await Promise.all([
      client.exchange.ready(),
      client.api.markets().getLatestMarketStats(SOL),
      client.api.orderbook().getOrderbook(SOL),
      Promise.allSettled(
        Array.from({ length: 5 }, (_, i) =>
          funding.getFundingRateHistory(SOL, {
            startTime: now - (i + 1) * week,
            endTime: now - i * week - 1,
            limit: 168,
          }),
        ),
      ),
    ]);
    const history = new Map(
      fundingWindows
        .flatMap((result) => (result.status === "fulfilled" ? result.value.rates : []))
        .map((row) => [row.timestamp, row] as const),
    );
    assert.equal(snapshot.exchange.programId, PHOENIX_PROGRAM_ADDRESS);
    const m = snapshot.markets.find(({ symbol }) => symbol === SOL);
    assert(m, "Phoenix SOL market is absent");
    const {
      context: { slot },
      value,
    } = await publicRpc.getMultipleAccountsInfoAndContext([
      new PublicKey(snapshot.exchange.globalConfig),
      new PublicKey(snapshot.exchange.perpAssetMap),
    ]);
    const [configAccount, assetMapAccount] = value;
    assert(configAccount && assetMapAccount, "Phoenix configuration accounts are absent");
    assert.equal(configAccount.owner.toBase58(), PHOENIX_PROGRAM_ADDRESS);
    assert.equal(assetMapAccount.owner.toBase58(), PHOENIX_PROGRAM_ADDRESS);
    const config = decodeGlobalConfiguration(configAccount.data);
    const asset = decodePerpAssetMap(assetMapAccount.data).metadata.entries.find(({ key }) => key === SOL);
    const spot = config.nativeSolSpotMetadata;
    assert(asset && spot?.isActive, "Native SOL collateral is unavailable");
    const onchainMark = asset.value.oraclePrice.markPrice;
    const priceTick = m.tickSize * 10 ** (m.baseLotsDecimals - config.quoteDecimals);
    const oracleSlot = Number(onchainMark.price.slot);
    const oracleMaxAgeSlots = Number(onchainMark.spotPriceComponent.staleThreshold);
    const spotHeadroom = spot.maxGlobalBalance - spot.currGlobalBalance;
    const depositCap = spotHeadroom > spot.maxPerTraderBalance ? spot.maxPerTraderBalance : spotHeadroom;
    assert(typeof book.mid === "number" && book.mid > 0 && stats.oracle_price > 0);
    const market = {
      status: snapshot.exchange.active && !m.isolatedOnly ? m.marketStatus : "paused",
      mark: Number(onchainMark.price.ticks) * priceTick,
      index: stats.oracle_price,
      mid: book.mid,
      slot,
      oracleSlot,
      oracleMaxAgeSlots,
      baseLotDecimals: m.baseLotsDecimals,
      priceTick,
      spotWeight: 1 - spot.maxMarginDiscountBps / 10_000,
      maintenanceFactor: (m.riskFactors.maintenanceBps ?? m.riskFactors.maintenance * 100) / 10_000,
      positivePnlFactor: (m.riskFactors.upnlBps ?? m.riskFactors.upnl * 100) / 10_000,
      takerFee: m.takerFee,
      nativeSolCap: Math.max(0, Number(depositCap) / 1e9),
      leverageTiers: m.leverageTiers.map((tier) => ({
        maxLots: Number(tier.maxSizeBaseLots),
        leverage: tier.maxLeverage,
        orderFactor: tier.limitOrderRiskFactor / 10_000,
      })),
      bids: book.bids,
      fundingSamples: fundingReturns([...history.values()], months),
    } satisfies MarketParameters;
    return {
      capturedAt: new Date().toISOString(),
      source: phoenixApi,
      bookSlot: book.slot,
      market,
      asks: book.asks,
      fundingHours: history.size,
      maxPerTraderSol: Number(spot.maxPerTraderBalance) / 1e9,
      globalSolHeadroom: Number(spotHeadroom) / 1e9,
    };
  } finally {
    client.dispose();
  }
}
