import assert from "node:assert/strict";
import {
  PHOENIX_PROGRAM_ADDRESS,
  createPhoenixClient,
  decodeGlobalConfiguration,
  decodePerpAssetMap,
} from "@ellipsis-labs/rise";
import { Connection, PublicKey } from "@solana/web3.js";
import { fundingSamples } from "../engine/funding.ts";
import type { MarketParameters } from "../engine/planner.ts";

const publicRpc = new Connection("https://api.mainnet-beta.solana.com", "confirmed");
export const phoenixApi = "https://perp-api.phoenix.trade";
export const SOL = "SOL";

type Client = ReturnType<typeof createPhoenixClient>;
type FundingRow = Awaited<
  ReturnType<ReturnType<Client["api"]["funding"]>["getFundingRateHistory"]>
>["rates"][number];
let fundingCache: { at: number; rows: FundingRow[] } | undefined;

/** The last 364 days of hourly funding, read as thirteen 28-day pages and kept for ten minutes. */
async function fundingHistoryRows(client: Client) {
  const now = Date.now();
  if (fundingCache && now - fundingCache.at < 600_000) return fundingCache.rows;
  const page = 28 * 86_400_000;
  const rows = new Map<number, FundingRow>();
  for (let i = 0; i < 13; i += 1) {
    const result = await client.api.funding().getFundingRateHistory(SOL, {
      startTime: now - (i + 1) * page,
      endTime: now - i * page - 1,
      limit: 1000,
    });
    for (const row of result.rates) rows.set(row.timestamp, row);
  }
  fundingCache = { at: now, rows: [...rows.values()] };
  return fundingCache.rows;
}

export async function fetchMarket(months: number) {
  const client = createPhoenixClient({
    apiUrl: phoenixApi,
    exchangeMetadata: { stream: false },
  });
  try {
    const history = await fundingHistoryRows(client);
    const [snapshot, stats, book] = await Promise.all([
      client.exchange.ready(),
      client.api.markets().getLatestMarketStats(SOL),
      client.api.orderbook().getOrderbook(SOL),
    ]);
    const fundingHistory = fundingSamples(history, months);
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
      fundingSamples: fundingHistory.samples,
    } satisfies MarketParameters;
    return {
      capturedAt: new Date().toISOString(),
      source: phoenixApi,
      bookSlot: book.slot,
      market,
      asks: book.asks,
      fundingHours: history.length,
      fundingMethod: fundingHistory.method,
      maxPerTraderSol: Number(spot.maxPerTraderBalance) / 1e9,
      globalSolHeadroom: Number(spotHeadroom) / 1e9,
    };
  } finally {
    client.dispose();
  }
}
