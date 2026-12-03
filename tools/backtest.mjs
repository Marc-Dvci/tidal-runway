import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function simulate(
  rows,
  { monthlyBurn = 10_000, initialSol = 2_411, months = 6, capSol = 1_000 } = {},
) {
  assert(rows.length && monthlyBurn > 0 && initialSol > 0 && months >= 1 && capSol > 0);
  const perpFee = 0.00035;
  const spotCost = 0.0015;
  const payDate = rows[0].date.slice(-2);
  const lockedUsd = months * monthlyBurn;
  let unhedgedSol = initialSol;
  // Upfront conversion keeps the next `months` of payroll in USDC, topped up on each payday.
  const converted = { sol: initialSol, usdc: 0, costs: 0 };
  // The Phoenix lock keeps the next `months` of payroll locked in short lots within the collateral cap.
  const locked = { sol: initialSol, cash: 0, lots: [], costs: 0, funding: 0 };
  const exposure = () => locked.lots.reduce((sum, lot) => sum + lot.sol, 0);
  const lockedValue = () => locked.lots.reduce((sum, lot) => sum + lot.sol * lot.entry, 0);
  function sellSpot(p, usd, price, key) {
    const sell = Math.min(p.sol, usd / (price * (1 - spotCost)));
    p.sol -= sell;
    p[key] += sell * price * (1 - spotCost);
    p.costs += sell * price * spotCost;
  }
  function closeLots(quantity, entryUsd, price) {
    let units = quantity;
    let usd = entryUsd;
    for (const lot of locked.lots) {
      if (units <= 1e-10 || usd <= 1e-6) break;
      const closed = Math.min(lot.sol, units, usd / lot.entry);
      locked.cash += closed * (lot.entry - price) - closed * price * perpFee;
      locked.costs += closed * price * perpFee;
      lot.sol -= closed;
      units -= closed;
      usd -= closed * lot.entry;
    }
    locked.lots = locked.lots.filter((lot) => lot.sol > 1e-10);
  }
  function convertedDay({ close: price }, index, monthly) {
    if (monthly && index > 0) converted.usdc -= monthlyBurn;
    if ((monthly || !index) && converted.usdc < lockedUsd)
      sellSpot(converted, lockedUsd - converted.usdc, price, "usdc");
    if (converted.usdc < 0) sellSpot(converted, -converted.usdc, price, "usdc");
    return Math.max(0, (converted.sol * price + converted.usdc) / monthlyBurn);
  }
  function lockedDay({ close: price, rate }, index, monthly) {
    const funding = exposure() * price * rate;
    locked.funding += funding;
    locked.cash += funding;
    if (monthly && index > 0) {
      // Each payday closes the oldest lots that locked one month of payroll.
      closeLots(Infinity, monthlyBurn, price);
      locked.cash -= monthlyBurn;
      if (locked.cash < 0) sellSpot(locked, -locked.cash, price, "cash");
    }
    if (monthly || !index) {
      const room = Math.min(locked.sol, capSol) - exposure();
      const add = Math.min(room, (lockedUsd - lockedValue()) / price);
      if (add > 1e-10) {
        locked.lots.push({ sol: add, entry: price });
        locked.cash -= add * price * perpFee;
        locked.costs += add * price * perpFee;
      } else if (room < -1e-10) closeLots(-room, Infinity, price);
    }
    const unrealized = locked.lots.reduce((sum, lot) => sum + lot.sol * (lot.entry - price), 0);
    return Math.max(0, (locked.sol * price + locked.cash + unrealized) / monthlyBurn);
  }
  const series = rows.map((row, index) => {
    const monthly = row.date.endsWith(`-${payDate}`);
    if (monthly && index > 0)
      unhedgedSol = Math.max(0, unhedgedSol - monthlyBurn / (row.close * (1 - spotCost)));
    return {
      date: row.date,
      solClose: row.close,
      fundingSource: row.source,
      unhedged: (unhedgedSol * row.close) / monthlyBurn,
      converted: convertedDay(row, index, monthly),
      locked: lockedDay(row, index, monthly),
    };
  });
  return {
    assumptions: { monthlyBurn, initialSol, months, capSol, perpFee, spotCost },
    openingDayHigh: rows[0].high,
    openingDayClose: rows[0].close,
    terminal: series.at(-1),
    minimum: Object.fromEntries(
      ["unhedged", "converted", "locked"].map((key) => [key, Math.min(...series.map((row) => row[key]))]),
    ),
    funding: locked.funding,
    costs: { converted: converted.costs, locked: locked.costs },
    series,
  };
}

/**
 * Funding received by one six-month lock started on each Phoenix day. The short sizes the whole
 * payroll at the start price and one slice closes every 30.4375 days. Positive values pay the short.
 */
export function fundingWindows(rows, { monthlyBurn = 10_000, months = 6 } = {}) {
  const phoenix = rows.filter(({ source }) => source === "phoenix");
  const paydays = Array.from({ length: months }, (_, k) => Math.round((k + 1) * 30.4375));
  const outcomes = [];
  for (let start = 0; start + paydays.at(-1) <= phoenix.length; start += 1) {
    const sol = (months * monthlyBurn) / phoenix[start].close;
    let funding = 0;
    let fees = sol * phoenix[start].close * 0.00035;
    for (let day = 0; day < paydays.at(-1); day += 1) {
      const row = phoenix[start + day];
      const open = months - paydays.filter((offset) => offset <= day).length;
      funding += (sol * open * row.close * row.rate) / months;
      if (paydays.includes(day + 1)) {
        const next = phoenix[start + day + 1] ?? row;
        fees += (sol / months) * next.close * 0.00035;
      }
    }
    outcomes.push({ from: phoenix[start].date, funding, fees });
  }
  const sorted = outcomes.map(({ funding }) => funding).sort((a, b) => a - b);
  const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return {
    lockedUsd: months * monthlyBurn,
    windows: outcomes.length,
    negativeWindows: sorted.filter((value) => value < 0).length,
    minimum: sorted[0],
    p05: at(0.05),
    median: at(0.5),
    maximum: sorted.at(-1),
    meanFees: outcomes.reduce((sum, { fees }) => sum + fees, 0) / outcomes.length,
  };
}

export function windowSensitivity(rows) {
  const windows = [];
  for (let start = 0; start + 365 <= rows.length; start += 30) {
    const window = rows.slice(start, start + 365);
    const { terminal } = simulate(window);
    windows.push({
      from: window[0].date,
      through: window.at(-1).date,
      lockedMinusConverted: terminal.locked - terminal.converted,
      lockedMinusUnhedged: terminal.locked - terminal.unhedged,
    });
  }
  const phoenix = rows.filter(({ source }) => source === "phoenix");
  assert(
    phoenix.length &&
      phoenix.every(({ date }, i) => !i || Date.parse(date) - Date.parse(phoenix[i - 1].date) === 86_400_000),
  );
  const { terminal, funding, costs } = simulate(phoenix);
  return {
    windows,
    phoenixFunding: { from: phoenix[0].date, days: phoenix.length, terminal, funding, costs },
    sixMonthLocks: fundingWindows(rows),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const history = JSON.parse(await readFile("data/history.json", "utf8"));
  if (process.argv.includes("--windows")) {
    console.log(JSON.stringify(windowSensitivity(history.rows), null, 2));
  } else {
    const result = simulate(history.rows);
    await writeFile("data/backtest.json", JSON.stringify(result) + "\n");
    console.log(result.terminal, result.minimum);
  }
}
