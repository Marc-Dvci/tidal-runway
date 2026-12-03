import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function simulate(
  rows,
  { monthlyBurn = 10_000, initialSol = 2_411, months = 6, capSol = 1_000, usdcRate = 0 } = {},
) {
  assert(rows.length && monthlyBurn > 0 && initialSol > 0 && months >= 1 && capSol > 0);
  const perpFee = 0.00035;
  const spotCost = 0.0015;
  const payDate = rows[0].date.slice(-2);
  const lockedUsd = months * monthlyBurn;
  let unhedgedSol = initialSol;
  // Upfront conversion keeps the next `months` of payroll in USDC, topped up on each payday.
  const converted = { sol: initialSol, usdc: 0, spotCosts: 0 };
  // The Phoenix lock keeps the next `months` of payroll locked in short lots within the collateral cap.
  const locked = { sol: initialSol, cash: 0, lots: [], spotCosts: 0, perpCosts: 0, funding: 0 };
  const exposure = () => locked.lots.reduce((sum, lot) => sum + lot.sol, 0);
  const lockedValue = () => locked.lots.reduce((sum, lot) => sum + lot.sol * lot.entry, 0);
  function sellSpot(p, usd, price, key) {
    const sell = Math.min(p.sol, usd / (price * (1 - spotCost)));
    p.sol -= sell;
    p[key] += sell * price * (1 - spotCost);
    p.spotCosts += sell * price * spotCost;
  }
  function closeLots(quantity, entryUsd, price) {
    let units = quantity;
    let usd = entryUsd;
    for (const lot of locked.lots) {
      if (units <= 1e-10 || usd <= 1e-6) break;
      const closed = Math.min(lot.sol, units, usd / lot.entry);
      locked.cash += closed * (lot.entry - price) - closed * price * perpFee;
      locked.perpCosts += closed * price * perpFee;
      lot.sol -= closed;
      units -= closed;
      usd -= closed * lot.entry;
    }
    locked.lots = locked.lots.filter((lot) => lot.sol > 1e-10);
  }
  // Idle dollars earn `usdcRate` a year in both policies.
  const interest = (balance) => (balance > 0 ? (balance * usdcRate) / 365 : 0);
  function convertedDay({ close: price }, index, monthly) {
    if (index > 0) converted.usdc += interest(converted.usdc);
    if (monthly && index > 0) converted.usdc -= monthlyBurn;
    if ((monthly || !index) && converted.usdc < lockedUsd)
      sellSpot(converted, lockedUsd - converted.usdc, price, "usdc");
    if (converted.usdc < 0) sellSpot(converted, -converted.usdc, price, "usdc");
    return Math.max(0, (converted.sol * price + converted.usdc) / monthlyBurn);
  }
  function lockedDay({ close: price, rate }, index, monthly) {
    const funding = exposure() * price * rate;
    locked.funding += funding;
    locked.cash += funding + (index > 0 ? interest(locked.cash) : 0);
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
        locked.perpCosts += add * price * perpFee;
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
    assumptions: { monthlyBurn, initialSol, months, capSol, perpFee, spotCost, usdcRate },
    openingDayHigh: rows[0].high,
    openingDayClose: rows[0].close,
    terminal: series.at(-1),
    minimum: Object.fromEntries(
      ["unhedged", "converted", "locked"].map((key) => [key, Math.min(...series.map((row) => row[key]))]),
    ),
    funding: locked.funding,
    costs: {
      converted: { spot: converted.spotCosts },
      locked: { spot: locked.spotCosts, perp: locked.perpCosts },
    },
    series,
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
    withUsdcInterest: { usdcRate: 0.04, terminal: simulate(rows, { usdcRate: 0.04 }).terminal },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const history = JSON.parse(await readFile("data/history.json", "utf8"));
  if (process.argv.includes("--windows")) {
    const windows = windowSensitivity(history.rows);
    await writeFile("data/backtest-windows.json", JSON.stringify(windows) + "\n");
    console.log(JSON.stringify(windows, null, 2));
  } else {
    const result = simulate(history.rows);
    await writeFile("data/backtest.json", JSON.stringify(result) + "\n");
    console.log(result.terminal, result.minimum);
  }
}
