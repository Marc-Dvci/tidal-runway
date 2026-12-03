# Treasury evidence

## Squads vault census

The public Solana RPC returned 161,179 Squads v4 multisigs at finalized slot 476,214,096. I derived each default vault PDA and read its SOL balance in batches of 100. The [census](../data/census-2026-12-01.json) found 88 default vaults at or above 1,000 SOL, with a combined balance of 669,289.61 SOL. Their median balance was 2,410.97 SOL. The JSON includes the finalized slot range because the balance reads ran across multiple slots. [Solana RPC](https://solana.com/docs/rpc/http/getprogramaccounts) · [Squads source](https://github.com/Squads-Protocol/v4)

Binance's 19 January 2025 SOLUSDT candle reached $295.83 intraday and closed at $252.42. At that high, a 2,411 SOL treasury had a value of $713,246, or 71 months of a $10,000 payroll. At the $66.81 Phoenix mark of the recorded lock on 3 December 2026, the same balance had a value of $161,079, or 16 months. [Binance spot candles](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market) · [Recorded lock](../runs/2026-12-03T09-01-36.955Z-476913209.json)

## Historical comparison

The [historical run](../data/backtest.json) starts with 2,411 SOL and spends $10,000 monthly. Each month it rolls a six-month short within the 1,000 SOL collateral cap. It uses 681 daily closes through 30 November 2026 and applies a 15 bps spot cost and 3.5 bps perpetual taker cost. I applied Phoenix funding on the 365 UTC days with all hourly observations and Binance funding on the other days. The [inputs](../data/history.json) retain the source on each row.

At the end, the unhedged treasury had 3.30 months of payroll and the rolling lock had 7.26 months. The short received $3,472.89 in funding, and the policy paid $458.65 in trading costs over the period. The backtest compares policy outcomes at daily closes and treats spot and futures close prices as equal.

I also started eleven overlapping 365-day comparisons 30 days apart. The rolling lock ended 1.70 to 3.70 months ahead under the same assumptions. In the 365 consecutive days with Phoenix funding, the same model ended at 11.11 months for the rolling lock and 8.62 months for the spot-sale baseline. These figures describe historical price paths.

![Historical treasury runway](backtest.png)

## Payroll cash at different prices

The replay compares selling the same initial SOL at entry, selling it on payday, and selling it on payday while closing a matched short. All three use the same SOL quantity and a common spot and futures price. The price scenario shows balances before trading fees and lets the reader add funding owed.

In the recorded first slice, a 25% price drop gives $7,499.89 of spot proceeds and $2,500.02 of realized short PnL before costs. The combined value is $9,999.91. Selling the same SOL upfront at the entry price gives $9,999.85 before costs. The hedge uses the SOL as collateral until the team closes or reduces the position. The USDC from the spot sale reaches Squads, and eligible Phoenix gains can follow in a separate proposal. [Recorded first payday](../runs/2026-12-03T09-01-36.955Z-476913209.json)

```sh
pnpm history 2026-12-01
pnpm backtest
pnpm backtest --windows
pnpm census
pnpm check:evidence
```
