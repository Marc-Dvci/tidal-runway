import { Decimal } from "decimal.js";
import { paydayRelease } from "./payday.ts";

export interface LockInput {
  monthlyBurn: number;
  months: number;
  /** The share of the hedged SOL posted to Phoenix. The vault keeps the rest and sells it on the paydays. */
  collateralRatio: number;
  fundingBuffer: number;
  vaultSol: number;
  vaultUsdc: number;
  impactBps: number;
  startAt: string;
}

export interface MarketParameters {
  status: string;
  mark: number;
  index: number;
  mid: number;
  slot: number;
  oracleSlot: number;
  oracleMaxAgeSlots: number;
  baseLotDecimals: number;
  priceTick: number;
  spotWeight: number;
  maintenanceFactor: number;
  positivePnlFactor: number;
  takerFee: number;
  nativeSolCap: number;
  leverageTiers: readonly { maxLots: number; leverage: number; orderFactor: number }[];
  bids: readonly (readonly [price: number, sol: number])[];
  /** Historical cumulative net funding returns for a short on the scheduled exposure. */
  fundingSamples: readonly number[];
}

const reasons = {
  input: "Enter a positive payroll, 1 to 24 whole months, and valid balances and tolerance.",
  "market-status": "Phoenix must report the SOL market as active.",
  "stale-price": "Wait for a fresh Phoenix SOL price before building the proposal.",
  "lot-size": "Increase the payroll until each payday has at least one Phoenix lot.",
  "market-size": "The requested hedge exceeds Phoenix's largest position tier.",
  "vault-sol": "The vault needs more SOL for this lock.",
  "vault-usdc": "The funding buffer exceeds the vault's USDC balance.",
  "spot-cap": "The requested deposit exceeds Phoenix's available SOL collateral capacity.",
  "book-depth": "The current bid book cannot fill the whole short within the selected price tolerance.",
  "initial-margin": "Post a larger share of the hedged SOL or add a USDC buffer to meet initial margin.",
} as const;

export type RefusalReason = keyof typeof reasons;
export interface Refusal {
  status: "refused";
  reason: RefusalReason;
  message: string;
  availableLots?: number;
}

export interface Payday {
  number: number;
  scheduledAt: string;
  closeLots: number;
  /** The SOL the payday sells for USDC: the slice of the short it buys back. */
  sellSol: number;
  /** The posted SOL Phoenix returns to the vault with the slice. */
  releaseSol: number;
  referenceUsd: number;
  /** The upside threshold of the short left open after this payday, with the USDC buffer unchanged. */
  thresholdAfter: number | null;
}

/** A vote that posts the SOL the vault kept, so the whole hedge is backed by posted SOL. */
export interface TopUp {
  /** Halfway from the entry to the upside threshold, where half the margin cushion remains. */
  price: number;
  sol: number;
  /** The upside threshold once the kept SOL is posted. */
  threshold: number | null;
}

export interface LockPlan {
  status: "ready";
  shortLots: number;
  shortSol: number;
  /** SOL posted to Phoenix at the lock. */
  collateralSol: number;
  /** Hedged SOL the vault keeps outside Phoenix and sells on the paydays. */
  keptSol: number;
  topUp: TopUp | null;
  requestedUsd: number;
  contractedUsd: number;
  executionPrice: number;
  limitPrice: number;
  impactBps: number;
  entryFeeUsd: number;
  initialMarginUsd: number;
  maintenanceUsd: number;
  effectiveCollateralUsd: number;
  leverage: number;
  upsideThreshold: number | null;
  fundingBuffer: number;
  recommendedBuffer: number | null;
  fundingUsdRange: [number, number] | null;
  paydays: Payday[];
}

export type LockDecision = LockPlan | Refusal | { status: "covered"; requestedUsd: number; message: string };

function refuse(reason: RefusalReason, availableLots?: number): Refusal {
  return { status: "refused", reason, message: reasons[reason], availableLots };
}

function validInput(input: LockInput): boolean {
  const { monthlyBurn, months, collateralRatio, fundingBuffer, vaultSol, vaultUsdc, impactBps, startAt } =
    input;
  return (
    [monthlyBurn, collateralRatio].every((value) => Number.isFinite(value) && value > 0) &&
    [fundingBuffer, vaultSol, vaultUsdc].every((value) => Number.isFinite(value) && value >= 0) &&
    Number.isInteger(months) &&
    months >= 1 &&
    months <= 24 &&
    Number.isInteger(impactBps) &&
    impactBps >= 0 &&
    impactBps < 10_000 &&
    Number.isFinite(Date.parse(startAt))
  );
}

/** Prices are USD per SOL. Leverage is selected by base lots, independent of price. */
export function upsideThreshold(args: {
  shortSol: number;
  spotSol: number;
  entryPrice: number;
  quoteCollateral: number;
  spotWeight: number;
  indexToMark: number;
  maintenanceFactor: number;
  leverage: number;
}): number | null {
  const {
    shortSol,
    spotSol,
    entryPrice,
    quoteCollateral,
    spotWeight,
    indexToMark,
    maintenanceFactor,
    leverage,
  } = args;
  const denominator = new Decimal(shortSol)
    .times(new Decimal(maintenanceFactor).div(leverage).plus(1))
    .minus(new Decimal(spotSol).times(spotWeight).times(indexToMark));
  if (denominator.lte(0)) return null;
  return new Decimal(shortSol).times(entryPrice).plus(quoteCollateral).div(denominator).toNumber();
}

export function marginAtMark(args: {
  shortSol: number;
  spotSol: number;
  entryPrice: number;
  mark: number;
  index: number;
  quoteCollateral: number;
  funding: number;
  spotWeight: number;
  positivePnlFactor: number;
  leverage: number;
  maintenanceFactor: number;
}): { unrealizedUsd: number; effectiveUsd: number; initialUsd: number; maintenanceUsd: number } {
  const unrealizedUsd = args.shortSol * (args.entryPrice - args.mark);
  const pnlFactor = unrealizedUsd > 0 ? args.positivePnlFactor : 1;
  const initialUsd = (args.shortSol * args.mark) / args.leverage;
  return {
    unrealizedUsd,
    effectiveUsd:
      args.quoteCollateral +
      args.funding +
      args.spotSol * args.index * args.spotWeight +
      unrealizedUsd * pnlFactor,
    initialUsd,
    maintenanceUsd: initialUsd * args.maintenanceFactor,
  };
}

function paydayDate(startAt: string, month: number): string {
  const date = new Date(startAt);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + month);
  const end = new Date(date);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, end.getUTCDate()));
  return date.toISOString();
}

export function paydayDelivery(args: {
  closeSol: number;
  sellSol: number;
  entryPrice: number;
  closePrice: number;
  spotPrice: number;
  realizedFunding: number;
  fees: number;
}): { deliveredUsd: number; unhedgedUsd: number; realizedPnlUsd: number } {
  const unhedgedUsd = args.sellSol * args.spotPrice;
  const realizedPnlUsd = args.closeSol * (args.entryPrice - args.closePrice);
  return {
    deliveredUsd: unhedgedUsd + realizedPnlUsd + args.realizedFunding - args.fees,
    unhedgedUsd,
    realizedPnlUsd,
  };
}

function walkBids(market: MarketParameters, shortLots: number, impactBps: number) {
  const scale = 10 ** market.baseLotDecimals;
  const tolerance = new Decimal(market.mid).times(10_000 - impactBps).div(10_000);
  const limit = tolerance.div(market.priceTick).ceil().times(market.priceTick);
  let filledLots = 0;
  let quote = new Decimal(0);
  for (const [price, sol] of market.bids) {
    if (limit.gt(price) || filledLots >= shortLots) break;
    const lots = Math.min(shortLots - filledLots, new Decimal(sol).times(scale).floor().toNumber());
    quote = quote.plus(new Decimal(price).times(lots));
    filledLots += lots;
  }
  return { filledLots, limitPrice: limit.toNumber(), quote };
}

/**
 * The price cap for buying back `lots` on payday or unlock. It allows `impactBps`
 * above the mid, rounded down to the tick, and returns null when the asks inside
 * that cap cannot fill every lot.
 */
export function closeBound(
  market: Pick<MarketParameters, "mid" | "priceTick" | "baseLotDecimals">,
  asks: readonly (readonly [price: number, sol: number])[],
  lots: number,
  impactBps: number,
) {
  const scale = 10 ** market.baseLotDecimals;
  const limit = new Decimal(market.mid)
    .times(10_000 + impactBps)
    .div(10_000)
    .div(market.priceTick)
    .floor()
    .times(market.priceTick);
  let filledLots = 0;
  let quote = new Decimal(0);
  for (const [price, sol] of asks) {
    if (limit.lt(price) || filledLots >= lots) break;
    const take = Math.min(lots - filledLots, new Decimal(sol).times(scale).floor().toNumber());
    quote = quote.plus(new Decimal(price).times(take));
    filledLots += take;
  }
  if (lots <= 0 || filledLots < lots) return null;
  return { limitPrice: limit.toNumber(), averagePrice: quote.div(lots).toNumber() };
}

function fundingEstimate(samples: readonly number[], exposure: number) {
  if (samples.length < 4) return { fundingUsdRange: null, recommendedBuffer: null };
  const ordered = [...samples].sort((a, b) => a - b);
  const quantile = (p: number) => ordered[Math.ceil(p * ordered.length) - 1] * exposure;
  return {
    fundingUsdRange: [quantile(0.05), quantile(0.95)] as [number, number],
    recommendedBuffer: new Decimal(Math.max(0, -quantile(0.05)))
      .toDecimalPlaces(2, Decimal.ROUND_CEIL)
      .toNumber(),
  };
}

export function smallerPlan(input: LockInput, market: MarketParameters) {
  const scale = 10 ** market.baseLotDecimals;
  // The vault holds the whole hedged SOL, and Phoenix's cap applies to the posted share.
  const lots = Math.min(
    Math.floor((input.vaultSol * scale) / Math.max(1, input.collateralRatio)),
    Math.floor((market.nativeSolCap * scale) / input.collateralRatio),
    market.leverageTiers.at(-1)?.maxLots ?? 0,
    walkBids(market, Number.MAX_SAFE_INTEGER, input.impactBps).filledLots,
  );
  const monthlyBurn = new Decimal(lots)
    .times(market.mark)
    .div(scale * input.months)
    .toDecimalPlaces(2, Decimal.ROUND_FLOOR)
    .toNumber();
  if (monthlyBurn <= 0 || monthlyBurn >= input.monthlyBurn) return null;
  const decision = planLock({ ...input, monthlyBurn }, market);
  if (decision.status !== "ready") return null;
  return { monthlyBurn, decision };
}

/** The longest tenor that keeps the requested monthly payroll. */
export function shorterPlan(input: LockInput, market: MarketParameters) {
  for (let months = input.months - 1; months >= 1; months -= 1) {
    const decision = planLock({ ...input, months }, market);
    if (decision.status === "ready") return { months, decision };
  }
  return null;
}

export function planLock(input: LockInput, market: MarketParameters): LockDecision {
  if (!validInput(input)) return refuse("input");
  const requestedUsd = new Decimal(input.monthlyBurn).times(input.months);
  if (requestedUsd.lte(input.vaultUsdc)) {
    return {
      status: "covered",
      requestedUsd: requestedUsd.toNumber(),
      message: "Vault USDC covers the requested payroll.",
    };
  }
  if (market.status !== "active") return refuse("market-status");
  const age = market.slot - market.oracleSlot;
  if (age < 0 || age > market.oracleMaxAgeSlots) return refuse("stale-price");
  const scale = 10 ** market.baseLotDecimals;
  const shortLots = requestedUsd.div(market.mark).times(scale).floor().toNumber();
  if (shortLots < input.months) return refuse("lot-size");
  const tier = market.leverageTiers.find(({ maxLots }) => shortLots <= maxLots);
  if (!tier) return refuse("market-size");

  const shortSol = shortLots / scale;
  // The posted SOL is a whole number of lots, so the kept SOL and every release are too.
  const collateralSol = new Decimal(shortLots).times(input.collateralRatio).floor().div(scale).toNumber();
  // The vault must hold every hedged SOL: what it posts and what it keeps for the paydays.
  if (Math.max(collateralSol, shortSol) > input.vaultSol) return refuse("vault-sol");
  if (input.fundingBuffer > input.vaultUsdc) return refuse("vault-usdc");
  if (collateralSol > market.nativeSolCap) return refuse("spot-cap");
  const execution = walkBids(market, shortLots, input.impactBps);
  if (execution.filledLots < shortLots) return refuse("book-depth", execution.filledLots);

  const executionPrice = execution.quote.div(shortLots).toNumber();
  const contractedUsd = execution.quote.div(scale).toNumber();
  const entryFeeUsd = contractedUsd * market.takerFee;
  const margin = marginAtMark({
    shortSol,
    spotSol: collateralSol,
    entryPrice: executionPrice,
    mark: market.mark,
    index: market.index,
    quoteCollateral: input.fundingBuffer - entryFeeUsd,
    funding: 0,
    spotWeight: market.spotWeight,
    positivePnlFactor: market.positivePnlFactor,
    leverage: tier.leverage,
    maintenanceFactor: market.maintenanceFactor,
  });
  if (margin.effectiveUsd < margin.initialUsd) return refuse("initial-margin");

  const risk = {
    shortSol,
    entryPrice: executionPrice,
    quoteCollateral: input.fundingBuffer - entryFeeUsd,
    spotWeight: market.spotWeight,
    indexToMark: market.index / market.mark,
    maintenanceFactor: market.maintenanceFactor,
    leverage: tier.leverage,
  };
  const threshold = upsideThreshold({ ...risk, spotSol: collateralSol });

  const quotient = Math.floor(shortLots / input.months);
  const extraLots = shortLots % input.months;
  // Each payday sells the SOL of the slice it buys back. Phoenix returns posted SOL only beyond what the rest of
  // the short needs, so a lock that keeps part of the hedged SOL in the vault sells that SOL first.
  const lamportsPerLot = BigInt(10 ** (9 - market.baseLotDecimals));
  let postedLamports = BigInt(new Decimal(collateralSol).times(1e9).toFixed(0));
  let openLots = shortLots;
  const paydays = Array.from({ length: input.months }, (_, index): Payday => {
    const closeLots = quotient + Number(index < extraLots);
    const release = paydayRelease({ postedLamports, closeLots, openLots, lamportsPerLot });
    postedLamports -= release;
    openLots -= closeLots;
    const sellSol = closeLots / scale;
    return {
      number: index + 1,
      scheduledAt: paydayDate(input.startAt, index + 1),
      closeLots,
      sellSol,
      releaseSol: Number(release) / 1e9,
      referenceUsd: executionPrice * sellSol,
      // A smaller short never sits in a lower leverage tier, so the lock's tier gives the conservative crossing.
      thresholdAfter: openLots
        ? upsideThreshold({ ...risk, shortSol: openLots / scale, spotSol: Number(postedLamports) / 1e9 })
        : null,
    };
  });
  const keptSol = Decimal.max(0, new Decimal(shortSol).minus(collateralSol)).toNumber();

  return {
    status: "ready",
    shortLots,
    shortSol,
    collateralSol,
    keptSol,
    topUp:
      keptSol > 0 && threshold !== null
        ? {
            price: (executionPrice + threshold) / 2,
            sol: keptSol,
            threshold: upsideThreshold({ ...risk, spotSol: shortSol }),
          }
        : null,
    requestedUsd: requestedUsd.toNumber(),
    contractedUsd,
    executionPrice,
    limitPrice: execution.limitPrice,
    impactBps: (1 - executionPrice / market.mid) * 10_000,
    entryFeeUsd,
    initialMarginUsd: margin.initialUsd,
    maintenanceUsd: margin.maintenanceUsd,
    effectiveCollateralUsd: margin.effectiveUsd,
    leverage: tier.leverage,
    upsideThreshold: threshold,
    fundingBuffer: input.fundingBuffer,
    ...fundingEstimate(market.fundingSamples, contractedUsd),
    paydays,
  };
}

/** Whole months of payroll the vault's USDC pays while it keeps the funding buffer. */
export function usdcMonths(input: Pick<LockInput, "monthlyBurn" | "vaultUsdc" | "fundingBuffer">) {
  const spare = new Decimal(input.vaultUsdc).minus(input.fundingBuffer);
  if (!(input.monthlyBurn > 0) || spare.lte(0)) return 0;
  return spare.div(input.monthlyBurn).floor().toNumber();
}

export interface RunwayDecision {
  /** Months of the runway the vault's USDC pays, after the funding buffer. */
  usdcMonths: number;
  /** The lock's own input: the months USDC leaves uncovered, and the USDC left once those months are set aside. */
  input: LockInput;
  decision: LockDecision;
}

/**
 * Plans a dollar runway of `input.months`. The vault's USDC pays the whole months it can while keeping the
 * funding buffer, and the lock covers the remaining months from SOL. Dollars are interchangeable, so the
 * lock's paydays come first and the set-aside USDC pays the months after them.
 */
export function planRunway(input: LockInput, market: MarketParameters): RunwayDecision {
  if (!validInput(input)) return { usdcMonths: 0, input, decision: refuse("input") };
  const covered = Math.min(input.months, usdcMonths(input));
  if (covered === input.months) {
    return {
      usdcMonths: covered,
      input,
      decision: {
        status: "covered",
        requestedUsd: new Decimal(input.monthlyBurn).times(input.months).toNumber(),
        message: "Vault USDC covers the requested payroll.",
      },
    };
  }
  const lockInput = {
    ...input,
    months: input.months - covered,
    vaultUsdc: new Decimal(input.vaultUsdc).minus(new Decimal(input.monthlyBurn).times(covered)).toNumber(),
  };
  return { usdcMonths: covered, input: lockInput, decision: planLock(lockInput, market) };
}
