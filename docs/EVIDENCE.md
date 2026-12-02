# Treasury evidence

The public Solana RPC returned 161,179 Squads v4 multisigs at finalized slot 476,214,096. I derived each default vault PDA and read its SOL balance in batches of 100. The [census](../data/census-2026-12-01.json) found 88 default vaults at or above 1,000 SOL, with a combined balance of 669,289.61 SOL. The JSON includes the finalized slot range because the balance reads ran across multiple slots. [Solana RPC](https://solana.com/docs/rpc/http/getprogramaccounts) · [Squads source](https://github.com/Squads-Protocol/v4)

Binance's 19 January 2025 SOLUSDT candle reached $295.83 intraday and closed at $252.42. A 100,000 SOL balance at that high had a value of $29.58 million. At the $72.96 Phoenix mark used for the lock, it had a value of $7.30 million. [Binance spot candles](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market)

The census balance values to $198.00 million at the January high and $48.83 million at the run mark. Both valuations use the same observed balance cohort. [Census valuations](../data/census-2026-12-01.json)

The [historical run](../data/backtest.json) starts with 100,000 SOL and spends $150,000 monthly. It uses 681 daily closes through 30 November 2026 and applies a 15 bps spot cost and 3.5 bps perpetual taker cost. I applied Phoenix funding on the 365 UTC days with all hourly observations and Binance funding on the other days. The [inputs](../data/history.json) retain the source on each row.

At the end, the baseline had 34.18 months of runway. The strategy with the 1,000 SOL cap had 35.03 months. The full-size hedge scenario had 41.96 months. The full-size line is a counterfactual using the same prices and costs. The backtest compares policy outcomes at daily closes. It treats spot and futures close prices as equal and applies the current collateral cap across the historical cap-constrained policy.

I also started eleven overlapping 365-day comparisons 30 days apart. The capped policy ended 0.36 to 0.99 months ahead under the same assumptions. In the 365 consecutive days with Phoenix funding, the same model ended at 39.86 months for the capped policy and 39.50 months for the spot-sale baseline. These figures describe historical price paths.

## Payroll cash at different prices

The replay compares selling the same initial SOL at entry, selling it on payday, and selling it on payday while closing a matched short. All three use the same SOL quantity and a common spot and futures price. The price scenario shows balances before trading fees and lets the reader add funding owed.

In the recorded first slice, a 25% price drop gives $3,748.80 of spot proceeds and $1,249.60 of realized short PnL before costs. The combined value is $4,998.40. Selling the same SOL upfront at the entry price also gives $4,998.40 before costs. The hedge uses the SOL as collateral until the team closes or reduces the position. The USDC from the spot sale reaches Squads, and eligible Phoenix gains can follow in a separate proposal. [Recorded first payday](../runs/2026-12-01T15-15-44.802Z-476212647.json)

![Historical treasury runway](backtest.png)

```sh
pnpm history 2026-12-01
pnpm backtest
pnpm backtest --windows
pnpm census
pnpm check:evidence
```
