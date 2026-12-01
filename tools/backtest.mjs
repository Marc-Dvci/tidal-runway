import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export function simulate(
  rows,
  { monthlyBurn = 150_000, initialSol = 100_000, months = 12, capSol = 1_000 } = {},
) {
  assert(rows.length && monthlyBurn > 0 && initialSol > 0 && months >= 1 && capSol > 0);
  const perpFee = 0.00035;
  const spotCost = 0.0015;
  const payDate = rows[0].date.slice(-2);
  let unhedgedSol = initialSol;
  const policy = (cap) => ({ sol: initialSol, cash: 0, lots: [], cap, fees: 0, funding: 0 });
  const ideal = policy(Infinity);
  const capped = policy(capSol);
  const exposure = (p) => p.lots.reduce((sum, lot) => sum + lot.sol, 0);
  function close(p, quantity, price) {
    let remaining = quantity;
    for (const lot of p.lots) {
      if (remaining <= 1e-10) break;
      const units = Math.min(remaining, lot.sol);
      p.cash += units * (lot.entry - price);
      const fee = units * price * perpFee;
      p.cash -= fee;
      p.fees += fee;
      lot.sol -= units;
      remaining -= units;
    }
    p.lots = p.lots.filter((lot) => lot.sol > 1e-10);
  }
  function applyDay(p, row, index, monthly) {
    const { close: price, rate } = row;
    const funding = exposure(p) * price * rate;
    p.funding += funding;
    p.cash += funding;
    if (monthly && index > 0) {
      close(p, exposure(p) / months, price);
      p.cash -= monthlyBurn;
      if (p.cash < 0) {
        const sell = Math.min(p.sol, -p.cash / (price * (1 - spotCost)));
        p.sol -= sell;
        p.cash += sell * price * (1 - spotCost);
        p.fees += sell * price * spotCost;
      }
    }
    if (monthly || !index) {
      const target = Math.min(p.sol, p.cap, (months * monthlyBurn) / price);
      const resize = target - exposure(p);
      if (resize > 1e-10) {
        p.lots.push({ sol: resize, entry: price });
        const fee = resize * price * perpFee;
        p.fees += fee;
        p.cash -= fee;
      } else if (resize < -1e-10) close(p, -resize, price);
    }
    const unrealized = p.lots.reduce((sum, lot) => sum + lot.sol * (lot.entry - price), 0);
    return Math.max(0, (p.sol * price + p.cash + unrealized) / monthlyBurn);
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
      capped: applyDay(capped, row, index, monthly),
      matched: applyDay(ideal, row, index, monthly),
    };
  });
  return {
    assumptions: { monthlyBurn, initialSol, months, capSol, perpFee, spotCost },
    openingDayHigh: rows[0].high,
    openingDayClose: rows[0].close,
    terminal: series.at(-1),
    minimum: Object.fromEntries(
      ["unhedged", "capped", "matched"].map((key) => [key, Math.min(...series.map((row) => row[key]))]),
    ),
    funding: { capped: capped.funding, matched: ideal.funding },
    fees: { capped: capped.fees, matched: ideal.fees },
    series,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const history = JSON.parse(await readFile("data/history.json", "utf8"));
  const result = simulate(history.rows);
  await writeFile("data/backtest.json", JSON.stringify(result) + "\n");
  console.log(result.terminal, result.minimum);
}
