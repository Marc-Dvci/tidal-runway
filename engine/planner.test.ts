import fc from "fast-check";
import { expect, test } from "vitest";
import { fixture, scoreCases } from "./cases/check.ts";
import {
  closeBound,
  marginAtMark,
  paydayDelivery,
  planLock,
  shorterPlan,
  smallerPlan,
  upsideThreshold,
} from "./planner.ts";

scoreCases("core");

test("keeps the monthly payroll and offers the longest tenor that fits capacity", () => {
  const input = { ...fixture.input, vaultUsdc: 0, fundingBuffer: 0, monthlyBurn: 100 };
  const market = { ...fixture.market, nativeSolCap: 6 };
  expect(planLock(input, market)).toMatchObject({ status: "refused", reason: "spot-cap" });
  const alternative = shorterPlan(input, market);
  expect(alternative?.months).toBeLessThan(input.months);
  expect(alternative?.decision.collateralSol).toBeLessThanOrEqual(6);
  expect(alternative?.decision.requestedUsd).toBe(100 * alternative!.months);
  expect(planLock({ ...input, months: alternative!.months + 1 }, market).status).toBe("refused");
});

test("a buy-back stays inside the tolerance above the mid and walks each ask once", () => {
  const market = { mid: 100, priceTick: 0.01, baseLotDecimals: 2 };
  const asks = [
    [100.02, 1],
    [100.05, 2],
    [100.2, 50],
  ] as const;
  expect(closeBound(market, asks, 250, 10)).toEqual({
    limitPrice: 100.1,
    averagePrice: (100.02 * 100 + 100.05 * 150) / 250,
  });
  expect(closeBound(market, asks, 301, 10)).toBeNull();
  expect(closeBound(market, asks, 301, 25)?.limitPrice).toBe(100.25);
  expect(closeBound(market, asks, 0, 10)).toBeNull();
});

test("provides no shorter tenor when one month exceeds capacity", () => {
  const input = { ...fixture.input, vaultUsdc: 0, fundingBuffer: 0, monthlyBurn: 1200 };
  expect(shorterPlan(input, { ...fixture.market, nativeSolCap: 6 })).toBeNull();
});

test("suggests a smaller quoted plan at the same tenor and order tolerance", () => {
  const input = { ...fixture.input, vaultUsdc: 0, fundingBuffer: 0, monthlyBurn: 1200 };
  const market = { ...fixture.market, nativeSolCap: 6 };
  const alternative = smallerPlan(input, market);
  expect(alternative?.monthlyBurn).toBeGreaterThan(0);
  expect(alternative?.monthlyBurn).toBeLessThan(input.monthlyBurn);
  expect(alternative?.decision.collateralSol).toBeLessThanOrEqual(6);
  expect(alternative?.decision.paydays).toHaveLength(input.months);
});

test.each([
  { market: { leverageTiers: [] }, monthlyBurn: 1200 },
  { market: {}, monthlyBurn: 1 },
  { market: { nativeSolCap: 6, status: "paused" }, monthlyBurn: 1200 },
])("provides no alternate plan without executable capacity", ({ market, monthlyBurn }) => {
  expect(smallerPlan({ ...fixture.input, monthlyBurn }, { ...fixture.market, ...market })).toBeNull();
});

test.each([
  { market: { fundingSamples: [0.01, 0.02, 0.01, 0.02] }, buffer: 0 },
  { market: { fundingSamples: [-0.05, 0.02, 0.01, 0.02] }, buffer: 60 },
  { market: { fundingSamples: [0.01] }, buffer: null },
])("funding buffer reserves only the downside of the historical distribution", ({ market, buffer }) => {
  const result = planLock(fixture.input, { ...fixture.market, ...market });
  expect(result).toMatchObject({ status: "ready", recommendedBuffer: buffer });
});

test.each([
  { monthlyBurn: Infinity },
  { vaultSol: -1 },
  { impactBps: -1 },
  { impactBps: 10_000 },
  { impactBps: 0.1 },
  { startAt: "invalid" },
])("rejects invalid values before issuing sizing instructions", (input) => {
  expect(planLock({ ...fixture.input, ...input }, fixture.market)).toMatchObject({
    status: "refused",
    reason: "input",
  });
});

test("the schedule preserves the calendar day where the month permits it", () => {
  const plan = planLock(fixture.input, fixture.market);
  expect(plan.status).toBe("ready");
  if (plan.status !== "ready") return;
  expect(plan.paydays.slice(0, 3).map(({ scheduledAt }) => scheduledAt)).toEqual([
    "2026-02-28T12:00:00.000Z",
    "2026-03-31T12:00:00.000Z",
    "2026-04-30T12:00:00.000Z",
  ]);
});

test("positive unrealized PnL receives the market discount and realized funding remains separate", () => {
  const margin = marginAtMark({
    shortSol: 3,
    spotSol: 3,
    entryPrice: 100,
    mark: 80,
    index: 79,
    quoteCollateral: -10,
    funding: -2,
    spotWeight: 0.8,
    positivePnlFactor: 0.5,
    leverage: 25,
    maintenanceFactor: 0.5,
  });
  expect(margin.unrealizedUsd).toBe(60);
  expect(margin.effectiveUsd).toBeCloseTo(207.6, 8);
});

test("payday applies the spot proceeds, futures PnL, funding and fees once", () => {
  expect(
    paydayDelivery({
      closeSol: 3,
      sellSol: 3,
      entryPrice: 100,
      closePrice: 120,
      spotPrice: 121,
      realizedFunding: -2,
      fees: 1,
    }),
  ).toEqual({ deliveredUsd: 300, unhedgedUsd: 363, realizedPnlUsd: -60 });
});

test("the analytic maintenance boundary matches a bisection over effective collateral", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 1_000 }),
      fc.integer({ min: 10, max: 400 }),
      fc.integer({ min: 25, max: 85 }),
      fc.integer({ min: 2, max: 25 }),
      fc.integer({ min: 0, max: 500 }),
      fc.integer({ min: 25, max: 100 }),
      (shortSol, entryPrice, weightPercent, leverage, quoteCollateral, postedPercent) => {
        const spotWeight = weightPercent / 100;
        const args = {
          shortSol,
          spotSol: (shortSol * postedPercent) / 100,
          entryPrice,
          quoteCollateral,
          spotWeight,
          maintenanceFactor: 0.5,
          leverage,
        };
        // The planner only opens a lock that meets initial margin at the entry price.
        fc.pre(
          quoteCollateral + args.spotSol * entryPrice * spotWeight >= (shortSol * entryPrice) / leverage,
        );
        const threshold = upsideThreshold({ ...args, indexToMark: 1 });
        expect(threshold).not.toBeNull();
        let low = entryPrice;
        let high = (entryPrice + quoteCollateral / shortSol) * 100;
        for (let iteration = 0; iteration < 55; iteration += 1) {
          const mark = (low + high) / 2;
          const m = marginAtMark({ ...args, index: mark, mark, funding: 0, positivePnlFactor: 1 });
          if (m.effectiveUsd >= m.maintenanceUsd) low = mark;
          else high = mark;
        }
        expect(threshold).toBeCloseTo((low + high) / 2, 8);
        const lowerWeight = upsideThreshold({ ...args, spotWeight: spotWeight * 0.75, indexToMark: 1 });
        expect(lowerWeight).toBeLessThan(threshold!);
      },
    ),
  );
});

test("lot sizing grows with the payroll or number of months", () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 23 }), fc.integer({ min: 1, max: 250 }), (months, monthlyBurn) => {
      const base = { ...fixture.input, months, monthlyBurn };
      const original = planLock(base, fixture.market);
      const increased = [
        planLock({ ...base, months: months + 1 }, fixture.market),
        planLock({ ...base, monthlyBurn: monthlyBurn + 1 }, fixture.market),
      ];
      expect(original.status).toBe("ready");
      for (const candidate of increased) {
        expect(candidate.status).toBe("ready");
        if (original.status === "ready" && candidate.status === "ready") {
          expect(candidate.shortLots).toBeGreaterThan(original.shortLots);
        }
      }
    }),
  );
});

test("flat prices and zero funding conserve the locked proceeds and all lots", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 24 }),
      fc.integer({ min: 100, max: 2_500 }),
      (months, burnCents) => {
        const decision = planLock({ ...fixture.input, months, monthlyBurn: burnCents / 100 }, fixture.market);
        expect(decision.status).toBe("ready");
        if (decision.status !== "ready") return;
        const proceeds = decision.paydays.reduce((acc, payday) => {
          const amount = paydayDelivery({
            closeSol: payday.closeLots / 100,
            sellSol: payday.sellSol,
            entryPrice: 100,
            closePrice: 100,
            spotPrice: 100,
            fees: 0,
            realizedFunding: 0,
          });
          return acc + amount.deliveredUsd;
        }, 0);
        expect(proceeds).toBeCloseTo(decision.contractedUsd, 8);
        expect(decision.paydays.reduce((acc, payday) => acc + payday.closeLots, 0)).toBe(decision.shortLots);
      },
    ),
  );
});

test("each payday sells its slice and Phoenix returns the slice's share of the posted SOL", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 24 }),
      fc.integer({ min: 1, max: 250 }),
      fc.integer({ min: 10, max: 150 }),
      (months, monthlyBurn, postedPercent) => {
        const collateralRatio = postedPercent / 100;
        const decision = planLock({ ...fixture.input, months, monthlyBurn, collateralRatio }, fixture.market);
        // A low share of a few lots rounds down to too little posted SOL for initial margin.
        if (decision.status === "refused") expect(decision.reason).toBe("initial-margin");
        fc.pre(decision.status === "ready");
        if (decision.status !== "ready") return;
        const lamports = (sol: number) => Math.round(sol * 1e9);
        const sold = decision.paydays.reduce((acc, day) => acc + lamports(day.sellSol), 0);
        const released = decision.paydays.reduce((acc, day) => acc + lamports(day.releaseSol), 0);
        expect(sold).toBe(lamports(decision.shortSol));
        expect(released).toBe(lamports(decision.collateralSol));
        expect(decision.keptSol).toBeCloseTo(Math.max(0, decision.shortSol - decision.collateralSol), 9);
        let posted = lamports(decision.collateralSol);
        let open = decision.shortLots;
        let threshold = decision.upsideThreshold!;
        for (const day of decision.paydays) {
          expect(day.sellSol).toBe(day.closeLots / 100);
          if (collateralRatio === 1) expect(day.releaseSol).toBe(day.sellSol);
          open -= day.closeLots;
          if (collateralRatio <= 1) {
            // Phoenix keeps the posted SOL the open short still needs and returns the rest.
            expect(lamports(day.releaseSol)).toBe(Math.max(0, posted - open * 1e7));
            if (open) expect(day.thresholdAfter!).toBeGreaterThanOrEqual(threshold - 1e-9);
          }
          posted -= lamports(day.releaseSol);
          if (open) threshold = day.thresholdAfter!;
          else expect(day.thresholdAfter).toBeNull();
        }
      },
    ),
  );
});

test("a partial lock keeps the rest of the hedged SOL and a top-up restores the fully posted threshold", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 10, max: 99 }),
      fc.integer({ min: 0, max: 50 }),
      (postedPercent, buffer) => {
        const input = { ...fixture.input, collateralRatio: postedPercent / 100, fundingBuffer: buffer };
        const market = fixture.market;
        const partial = planLock({ ...input, vaultUsdc: buffer }, market);
        const full = planLock({ ...input, vaultUsdc: buffer, collateralRatio: 1 }, market);
        expect(partial.status === "ready" && full.status === "ready").toBe(true);
        if (partial.status !== "ready" || full.status !== "ready") return;
        expect(partial.keptSol).toBeGreaterThan(0);
        expect(partial.topUp?.sol).toBe(partial.keptSol);
        expect(partial.topUp?.threshold).toBeCloseTo(full.upsideThreshold!, 9);
        expect(partial.upsideThreshold!).toBeLessThan(full.upsideThreshold!);
        // The top-up price is where half of the margin cushion above maintenance remains.
        const cushion = (price: number) => {
          const m = marginAtMark({
            shortSol: partial.shortSol,
            spotSol: partial.collateralSol,
            entryPrice: partial.executionPrice,
            mark: price,
            index: price,
            quoteCollateral: buffer - partial.entryFeeUsd,
            funding: 0,
            spotWeight: market.spotWeight,
            positivePnlFactor: market.positivePnlFactor,
            leverage: partial.leverage,
            maintenanceFactor: market.maintenanceFactor,
          });
          return m.effectiveUsd - m.maintenanceUsd;
        };
        expect(cushion(partial.topUp!.price)).toBeCloseTo(cushion(partial.executionPrice) / 2, 6);
        expect(full.keptSol).toBe(0);
        expect(full.topUp).toBeNull();
      },
    ),
  );
});

test("a partial lock still needs the whole hedged SOL in the vault", () => {
  const input = { ...fixture.input, collateralRatio: 0.5 };
  expect(planLock({ ...input, vaultSol: 11.99 }, fixture.market)).toMatchObject({ reason: "vault-sol" });
  expect(planLock({ ...input, vaultSol: 12 }, fixture.market)).toMatchObject({
    status: "ready",
    collateralSol: 6,
    keptSol: 6,
  });
  // Posting half the SOL halves the collateral each payday needs under Phoenix's cap.
  const capped = { ...fixture.market, nativeSolCap: 6 };
  expect(planLock({ ...fixture.input, collateralRatio: 1 }, capped)).toMatchObject({ reason: "spot-cap" });
  expect(planLock(input, capped)).toMatchObject({ status: "ready", collateralSol: 6 });
  const smaller = smallerPlan({ ...input, monthlyBurn: 1200, vaultSol: 50 }, fixture.market);
  expect(smaller?.decision.shortSol).toBeLessThanOrEqual(50);
});
