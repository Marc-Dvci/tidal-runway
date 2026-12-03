export interface HourlyFundingRate {
  timestamp: number;
  fundingRatePercentage: string;
}

const hoursPerBlock = 7 * 24;

/** Splits the history wherever consecutive observations are not one hour apart. */
function contiguousRuns(sorted: readonly HourlyFundingRate[]): HourlyFundingRate[][] {
  const runs: HourlyFundingRate[][] = [];
  for (const row of sorted) {
    const current = runs.at(-1);
    const previous = current?.at(-1);
    const gap = previous ? row.timestamp - previous.timestamp : 0;
    if (current && gap >= 3_540 && gap <= 3_660) current.push(row);
    else runs.push([row]);
  }
  return runs;
}

/**
 * Replay historical seven-day blocks over a shrinking short. Each complete
 * block of consecutive hours supplies one return at its observed pace.
 * Positive hourly rates pay a short. Resulting values are projections,
 * especially beyond the data window.
 */
export function fundingReturns(rates: readonly HourlyFundingRate[], months: number): number[] {
  const holdingHours = (months * 365.25 * 24) / 12;
  const exposureHours = (holdingHours * (months + 1)) / (2 * months);
  const sorted = [...rates].sort((a, b) => a.timestamp - b.timestamp);
  const outcomes: number[] = [];
  for (const run of contiguousRuns(sorted)) {
    for (let start = 0; start + hoursPerBlock <= run.length; start += hoursPerBlock) {
      let total = 0;
      for (const row of run.slice(start, start + hoursPerBlock)) {
        const rate = Number(row.fundingRatePercentage);
        if (!Number.isFinite(rate)) throw new Error("Invalid Phoenix funding rate");
        total += rate / 100;
      }
      outcomes.push((total * exposureHours) / hoursPerBlock);
    }
  }
  return outcomes;
}
