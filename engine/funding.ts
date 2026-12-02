export interface HourlyFundingRate {
  timestamp: number;
  fundingRatePercentage: string;
}

/**
 * Replay historical seven-day blocks over a shrinking short. Each contiguous
 * block supplies one return at its observed pace. Positive hourly rates pay a
 * short. Resulting values are projections, especially beyond the data window.
 */
export function fundingReturns(rates: readonly HourlyFundingRate[], months: number): number[] {
  const hoursPerBlock = 7 * 24;
  const holdingHours = (months * 365.25 * 24) / 12;
  const exposureHours = (holdingHours * (months + 1)) / (2 * months);
  const sorted = [...rates].sort((a, b) => a.timestamp - b.timestamp);
  const outcomes: number[] = [];
  for (let start = 0; start + hoursPerBlock <= sorted.length; start += hoursPerBlock) {
    let total = 0;
    let contiguous = true;
    for (let index = start; index < start + hoursPerBlock; index += 1) {
      const rate = Number(sorted[index].fundingRatePercentage);
      if (!Number.isFinite(rate)) throw new Error("Invalid Phoenix funding rate");
      if (index > start) {
        const gap = sorted[index].timestamp - sorted[index - 1].timestamp;
        if (gap < 3_540 || gap > 3_660) contiguous = false;
      }
      total += rate / 100;
    }
    if (contiguous) outcomes.push((total * exposureHours) / hoursPerBlock);
  }
  return outcomes;
}
