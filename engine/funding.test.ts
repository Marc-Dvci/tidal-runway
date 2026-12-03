import { expect, test } from "vitest";
import { fundingReturns } from "./funding.ts";

const hours = (count: number, start = 0, percent = "0.001") =>
  Array.from({ length: count }, (_, i) => ({
    timestamp: start + i * 3_600,
    fundingRatePercentage: percent,
  }));

test("each complete week of consecutive hours yields one projected return", () => {
  const [week] = fundingReturns(hours(168), 1);
  const exposureHours = (365.25 * 24) / 12;
  expect(week).toBeCloseTo((168 * 0.00001 * exposureHours) / 168, 12);
  expect(fundingReturns(hours(167), 1)).toEqual([]);
});

test("a missing hour starts a new block instead of discarding the rest of the history", () => {
  const before = hours(200);
  const after = hours(340, before.at(-1)!.timestamp + 7_200);
  expect(fundingReturns([...after, ...before], 6)).toHaveLength(3);
});

test("blocks never span a gap in the hourly history", () => {
  const first = hours(100);
  const second = hours(100, first.at(-1)!.timestamp + 7_200);
  expect(fundingReturns([...first, ...second], 6)).toEqual([]);
});

test("negative rates charge the short", () => {
  expect(fundingReturns(hours(168, 0, "-0.002"), 3)[0]).toBeLessThan(0);
});

test("rejects a rate that is not a number", () => {
  expect(() => fundingReturns(hours(168, 0, "n/a"), 3)).toThrow("Invalid Phoenix funding rate");
});
