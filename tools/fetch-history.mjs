import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const day = 86_400_000;
const start = Date.parse("2025-01-19T00:00:00Z");
const end = Date.parse(`${process.argv[2] ?? new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const spotEndpoint = "https://api.binance.com/api/v3/klines";
const binanceFunding = "https://fapi.binance.com/fapi/v1/fundingRate";
const phoenixFunding = "https://perp-api.phoenix.trade/v1/funding/SOL/rates";

async function get(endpoint, params) {
  const url = `${endpoint}?${new URLSearchParams(params)}`;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!response.ok) throw new Error(`${response.status} for ${url}`);
      return await response.json();
    } catch (error) {
      if (attempt === 3) throw error;
      await delay(400 * 2 ** attempt);
    }
  }
}

const daily = await get(spotEndpoint, {
  symbol: "SOLUSDT",
  interval: "1d",
  startTime: start,
  endTime: end - 1,
  limit: 1000,
});
assert.equal(daily.length, (end - start) / day);
const rates = new Map();
for (let time = start; time < end;) {
  const items = await get(binanceFunding, {
    symbol: "SOLUSDT",
    startTime: time,
    endTime: end - 1,
    limit: 1000,
  });
  if (!items.length) break;
  for (const { fundingTime, fundingRate } of items) {
    const date = Math.floor(fundingTime / day) * day;
    rates.set(date, (rates.get(date) ?? 0) + Number(fundingRate));
  }
  time = items.at(-1).fundingTime + 1;
}

const hourly = new Map();
const firstPhoenix = Date.parse("2025-12-01T00:00:00Z");
for (let time = firstPhoenix; time < end; time += 28 * day) {
  const series = await get(phoenixFunding, {
    startTime: time,
    endTime: Math.min(end - 1, time + 28 * day - 1),
    limit: 1000,
  });
  for (const row of series.rates) {
    const ts = row.timestamp > 10 ** 12 ? row.timestamp : row.timestamp * 1000;
    if (ts >= start && ts < end)
      hourly.set(Math.round(ts / 3_600_000), Number(row.fundingRatePercentage) / 100);
  }
}
const phoenixDaily = new Map();
for (const [hour, rate] of hourly) {
  assert(Number.isFinite(rate));
  const date = Math.floor(hour / 24) * day;
  const entry = phoenixDaily.get(date) ?? { rate: 0, hours: 0 };
  entry.rate += rate;
  entry.hours += 1;
  phoenixDaily.set(date, entry);
}
const rows = daily.map(([timestamp, , high, , close]) => {
  const phoenix = phoenixDaily.get(timestamp);
  const source = phoenix?.hours === 24 ? "phoenix" : "binance";
  const rate = source === "phoenix" ? phoenix.rate : rates.get(timestamp);
  assert(Number.isFinite(rate), `Funding data is absent for ${new Date(timestamp).toISOString()}`);
  return {
    date: new Date(timestamp).toISOString().slice(0, 10),
    close: Number(close),
    high: Number(high),
    rate,
    source,
  };
});

await mkdir("data", { recursive: true });
await writeFile(
  "data/history.json",
  JSON.stringify({
    price: spotEndpoint,
    funding: { binance: binanceFunding, phoenix: phoenixFunding },
    interval: "UTC day",
    rows,
  }) + "\n",
);
console.log(
  rows.length,
  "daily prices,",
  rows.filter(({ source }) => source === "phoenix").length,
  "Phoenix funding days",
);
