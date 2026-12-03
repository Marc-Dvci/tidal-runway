import { expect, test } from "vitest";
import { fundingReturns, fundingSamples, tenorFundingReturns } from "./funding.ts";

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

test("a payment cranked late in its hour keeps the history contiguous", () => {
  const history = hours(168);
  history[100] = { ...history[100], timestamp: history[100].timestamp + 982 };
  expect(fundingReturns(history, 1)).toHaveLength(1);
  const doubled = [...hours(100), ...hours(68, 99 * 3_600 + 982)];
  expect(fundingReturns(doubled, 1)).toEqual([]);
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
  expect(() => tenorFundingReturns(hours(800, 0, "n/a"), 1)).toThrow("Invalid Phoenix funding rate");
});

test("a whole-tenor window weights each hour by the slices still open", () => {
  const [window] = tenorFundingReturns(hours(1461), 2);
  // 731 hours with both slices open, then 730 hours with one.
  expect(window).toBeCloseTo(0.00001 * (731 + 730 / 2), 12);
});

test("whole-tenor windows start once a day and never span a gap", () => {
  expect(tenorFundingReturns(hours(731 + 72), 1)).toHaveLength(4);
  const first = hours(731);
  const second = hours(731, first.at(-1)!.timestamp + 7_200);
  expect(tenorFundingReturns([...second, ...first], 1)).toHaveLength(2);
  expect(tenorFundingReturns(hours(730), 1)).toEqual([]);
});

test("the planner uses whole-tenor windows when four exist and weekly blocks otherwise", () => {
  expect(fundingSamples(hours(731 + 72), 1)).toMatchObject({ method: "tenor" });
  expect(fundingSamples(hours(731 + 72), 1).samples).toHaveLength(4);
  const weekly = fundingSamples(hours(336), 6);
  expect(weekly.method).toBe("weekly");
  expect(weekly.samples).toEqual(fundingReturns(hours(336), 6));
});
