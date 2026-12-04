import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { upsideThreshold } from "../engine/planner.ts";
import { paydayRelease } from "../engine/payday.ts";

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

/**
 * Replays a six-month lock from every day with six whole months of history, for each posted share and release
 * rule, against SOL's daily highs. With top-ups, the team posts the kept SOL on the day the high reaches the
 * top-up price, and the result counts those windows and the windows that still reached the threshold. Without
 * top-ups, it counts the windows whose high reached the upside threshold before the payday that lowers it. The
 * market parameters are the recorded SOL market's: spot weight 0.8, maintenance factor 0.5, 25 times leverage and
 * an index equal to the mark. "kept-first" is the app's release rule (paydayRelease); "proportional" releases each
 * slice's share of the posted SOL, for comparison.
 */
export function topUpWindows(
  rows,
  { monthlyBurn = 10_000, months = 6, buffer = 500, shares = [1, 0.5] } = {},
) {
  const market = { spotWeight: 0.8, maintenanceFactor: 0.5, leverage: 25, indexToMark: 1, takerFee: 0.00035 };
  const lamportsPerLot = 10_000_000n;
  const day = 86_400_000;
  const replay = (start, share, policy, topUps) => {
    const opened = new Date(rows[start].date);
    const paydays = Array.from({ length: months }, (_, k) => {
      const date = new Date(opened);
      date.setUTCMonth(date.getUTCMonth() + k + 1);
      return (date.getTime() - opened.getTime()) / day;
    });
    if (start + paydays.at(-1) >= rows.length) return null;
    const entry = rows[start].close;
    const shortLots = Math.floor(((monthlyBurn * months) / entry) * 100);
    const quoteCollateral = buffer - (shortLots / 100) * entry * market.takerFee;
    const crossing = (openLots, posted) =>
      upsideThreshold({
        ...market,
        shortSol: openLots / 100,
        spotSol: Number(posted) / 1e9,
        entryPrice: entry,
        quoteCollateral,
      });
    let open = shortLots;
    let posted = BigInt(Math.floor(shortLots * share)) * lamportsPerLot;
    let toppedUp = false;
    let crossed = false;
    for (let k = 0, offset = 1; k < months; k += 1) {
      for (; offset <= paydays[k]; offset += 1) {
        const threshold = crossing(open, posted);
        const high = rows[start + offset].high;
        const matched = BigInt(open) * lamportsPerLot;
        if (topUps && threshold !== null && posted < matched && high >= (entry + threshold) / 2) {
          posted = matched;
          toppedUp = true;
        }
        const after = crossing(open, posted);
        if (after !== null && high >= after) crossed = true;
      }
      const closeLots = Math.floor(shortLots / months) + Number(k < shortLots % months);
      const release =
        policy === "kept-first"
          ? paydayRelease({ postedLamports: posted, closeLots, openLots: open, lamportsPerLot })
          : closeLots >= open
            ? posted
            : (posted * BigInt(closeLots)) / BigInt(open);
      posted -= release;
      open -= closeLots;
    }
    return { toppedUp, crossed };
  };
  const results = [];
  for (const policy of ["kept-first", "proportional"]) {
    for (const share of shares) {
      const tally = { policy, share, windows: 0, topUps: 0, crossedAfterTopUp: 0, crossedWithoutTopUp: 0 };
      for (let start = 0; ; start += 1) {
        const withTopUps = replay(start, share, policy, true);
        if (!withTopUps) break;
        tally.windows += 1;
        tally.topUps += Number(withTopUps.toppedUp);
        tally.crossedAfterTopUp += Number(withTopUps.crossed);
        tally.crossedWithoutTopUp += Number(replay(start, share, policy, false).crossed);
      }
      results.push(tally);
    }
  }
  return {
    assumptions: { monthlyBurn, months, buffer, ...market, from: rows[0].date, through: rows.at(-1).date },
    results,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const history = JSON.parse(await readFile("data/history.json", "utf8"));
  if (process.argv.includes("--top-ups")) {
    const result = topUpWindows(history.rows);
    await writeFile("data/topup-windows.json", JSON.stringify(result) + "\n");
    console.log(JSON.stringify(result, null, 2));
  } else if (process.argv.includes("--windows")) {
    const windows = windowSensitivity(history.rows);
    await writeFile("data/backtest-windows.json", JSON.stringify(windows) + "\n");
    console.log(JSON.stringify(windows, null, 2));
  } else {
    const result = simulate(history.rows);
    await writeFile("data/backtest.json", JSON.stringify(result) + "\n");
    console.log(result.terminal, result.minimum);
  }
}
