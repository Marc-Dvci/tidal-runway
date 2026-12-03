export interface HourlyFundingRate {
  timestamp: number;
  fundingRatePercentage: string;
}

const hoursPerBlock = 7 * 24;

/**
 * Splits the history wherever consecutive observations do not fall in consecutive hours.
 * A payment cranked a few minutes late still belongs to its hour.
 */
function contiguousRuns(sorted: readonly HourlyFundingRate[]): HourlyFundingRate[][] {
  const runs: HourlyFundingRate[][] = [];
  const hour = (row: HourlyFundingRate) => Math.round(row.timestamp / 3_600);
  for (const row of sorted) {
    const current = runs.at(-1);
    const previous = current?.at(-1);
    if (current && previous && hour(row) - hour(previous) === 1) current.push(row);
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

/**
 * Replay the whole tenor from every day of consecutive history. The short starts at
 * the full scheduled exposure and closes one slice each month, so each window returns
 * the net funding to the short as a fraction of the initial notional.
 */
export function tenorFundingReturns(rates: readonly HourlyFundingRate[], months: number): number[] {
  const hours = Math.round((months * 365.25 * 24) / 12);
  const sorted = [...rates].sort((a, b) => a.timestamp - b.timestamp);
  const outcomes: number[] = [];
  for (const run of contiguousRuns(sorted)) {
    const values = run.map((row) => {
      const rate = Number(row.fundingRatePercentage);
      if (!Number.isFinite(rate)) throw new Error("Invalid Phoenix funding rate");
      return rate / 100;
    });
    for (let start = 0; start + hours <= values.length; start += 24) {
      let total = 0;
      for (let hour = 0; hour < hours; hour += 1) {
        const open = months - Math.floor((hour * months) / hours);
        total += (values[start + hour] * open) / months;
      }
      outcomes.push(total);
    }
  }
  return outcomes;
}

/** Whole-tenor windows when the history holds at least four, otherwise weekly blocks. */
export function fundingSamples(rates: readonly HourlyFundingRate[], months: number) {
  const windows = tenorFundingReturns(rates, months);
  return windows.length >= 4
    ? { method: "tenor" as const, samples: windows }
    : { method: "weekly" as const, samples: fundingReturns(rates, months) };
}
