import { expect, test } from "vitest";
import { eligibleGainRelease, paydayRelease, paydaySettlement } from "./payday.ts";

const payday = {
  target: 5_000_000_000n,
  credited: 3_750_000_000n,
  gain: 1_250_000_000n,
  collateral: 1_550_000_000n,
  reserve: 300_000_000n,
};

test.each([
  [{}, 1_250_000_000n],
  [{ gain: 1_000_000_000n }, 1_000_000_000n],
  [{ collateral: 350_000_000n }, 50_000_000n],
  [{ credited: 4_900_000_000n }, 100_000_000n],
  [{ credited: 5_000_000_000n }, 0n],
  [{ gain: -10_000_000n }, 0n],
  [{ collateral: 250_000_000n }, 0n],
] as const)("limits a payday release to the spendable shortfall and reserve", (override, expected) => {
  expect(eligibleGainRelease({ ...payday, ...override })).toBe(expected);
});

test.each([
  // A 25% drop: 150 SOL shorted at $66 and bought back at $49.50 with a 3.5 bps fee.
  [{ closeLimit: 49.5 }, 2_472_401_250n],
  // A 25% rise returns the loss and the fee to Phoenix.
  [{ closeLimit: 82.5 }, -2_479_331_250n],
  // A flat price still returns the fee.
  [{ closeLimit: 66 }, -3_465_000n],
] as const)("settles a payday slice at its buy-back limit", (override, expected) => {
  const slice = { closeSol: 150, entryPrice: 66, takerFee: 0.00035 };
  expect(paydaySettlement({ ...slice, ...override })).toBe(expected);
});

test("a settlement never pays out more than the fill realizes", () => {
  const slice = { closeSol: 150.92, entryPrice: 65.39, takerFee: 0.00035, closeLimit: 64.11 };
  const settlement = paydaySettlement(slice);
  for (const fill of [64.11, 64.05, 63.9]) {
    const realized = slice.closeSol * (slice.entryPrice - fill) - slice.closeSol * fill * slice.takerFee;
    expect(Number(settlement) / 1e6).toBeLessThanOrEqual(realized);
  }
});

test("a partial lock sells the kept SOL first and Phoenix returns posted SOL once it backs the open short", () => {
  const lamportsPerLot = 10_000_000n;
  const posted = 436_105_000_000n;
  const release = (postedLamports: bigint, closeLots: number, openLots: number) =>
    paydayRelease({ postedLamports, closeLots, openLots, lamportsPerLot });
  // Half posted: the first three slices come from the vault, then each slice releases its own SOL.
  expect(release(posted, 14_537, 87_221)).toBe(0n);
  expect(release(436_100_000_000n, 14_537, 43_610)).toBe(145_370_000_000n);
  expect(release(290_730_000_000n, 14_537, 29_073)).toBe(145_370_000_000n);
  expect(release(posted, 14_536, 14_536)).toBe(posted);
  // Fully posted: each slice releases exactly its SOL.
  expect(release(872_210_000_000n, 14_537, 87_221)).toBe(145_370_000_000n);
  // Posted beyond the short: the slice releases its share of the posted SOL.
  expect(release(1_200n * lamportsPerLot, 100, 800)).toBe(150n * lamportsPerLot);
});
