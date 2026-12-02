import { expect, test } from "vitest";
import { eligibleGainRelease } from "./payday.ts";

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
