# Treasury evidence

## Squads vault census

The public Solana RPC returned 161,179 Squads v4 multisigs at finalized slot 476,214,096. I derived each default vault PDA and read its SOL balance in batches of 100. The [census](../data/census-2026-12-01.json) found 88 default vaults at or above 1,000 SOL, with a combined balance of 669,289.61 SOL. Their median balance was 2,410.97 SOL. The JSON includes the finalized slot range because the balance reads ran across multiple slots. [Solana RPC](https://solana.com/docs/rpc/http/getprogramaccounts) · [Squads source](https://github.com/Squads-Protocol/v4)

Binance's 19 January 2025 SOLUSDT candle reached $295.83 intraday and closed at $252.42. At that high, a 2,411 SOL treasury had a value of $713,246, or 71 months of a $10,000 payroll. At the $68.79 Phoenix mark of the recorded lock on 3 December 2026, the same balance had a value of $165,853, or 16 months. [Binance spot candles](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market) · [Recorded lock](../runs/2026-12-03T16-17-57.001Z-477035074.json)

Phoenix accepts up to 1,000 SOL of native SOL collateral per trader account. At the recorded lock, the exchange-wide headroom for native SOL collateral was 42,217 SOL. A six-month lock of a $10,000 payroll posted 872.21 SOL, which fits the per-trader limit. [Recorded market source](../runs/2026-12-03T16-17-57.001Z-477035074.json) · [Phoenix collateral](https://docs.phoenix.trade/phoenix/collateral-and-accounts/collateral)

## Stablecoin payments from the same vaults

I read the USDC, USDT, PYUSD and USDG history of the 88 vaults' associated token accounts for September, October and November 2026, up to 20 transactions per vault and month. In 23 vaults, at least one month had more transactions than the read, and 9 reached the 20,000-signature history cap, so these counts are lower bounds. At least twelve vaults sent stablecoins out in each of the three months, and at least 24 did so in at least one. At least six converted SOL into stablecoins: the transactions read show 2,511.11 SOL sold for $257,601.88. Four of the twelve monthly payers were among them. [Stablecoin activity](../data/payroll-2026-12-01.json) · [Script](../tools/payroll.mjs)

Among the monthly payers that also sold SOL, the vault closest to the census median held 2,025 SOL. It sent $10,080 in total to the same three recipients in each of the three months. It sold SOL for about two months of those payments at a time: 202.60 SOL for $20,178 of stablecoins in September and 255.50 SOL for $20,165 in November. The November sale took 26% more SOL for about the same dollars. A six-month lock lets a team in that position fix the dollars once and close one slice each payday.

The [vault index](../data/vault-index-2026-12-01.json) maps each of the 88 census vaults to its Squads multisig and lists the stablecoins it sent in each scanned month. `tools/vault-index.mjs` derives it from the census discovery file with no RPC, and `pnpm check:evidence` derives every vault from its multisig again and compares the payments with the scan. The replay uses it to read a census vault from its vault address and to start that vault's plan from its own monthly payments.

## Funding reserve

The planner read 8,736 hourly Phoenix SOL funding rates covering the 364 days before the lock. It replayed the six-month schedule from each day with complete hourly data, closing one slice a month. The 182 windows overlap, so they describe one year of funding from 182 starting days. Of the 182 windows, 103 paid the short and 79 cost it. Applied to the locked notional, net funding ranged from a $444.16 cost at the 5th percentile to $1,517.19 of income at the 95th. The planner set the reserve estimate to $444.16, and the recorded lock posted a $500 USDC buffer. The recorded run held the short across Phoenix's hourly funding updates, and the two paydays settled $0.78 and $0.58 of funding to the short. [Funding windows](../engine/funding.ts) · [Phoenix funding](https://docs.phoenix.trade/phoenix/margin-and-risk/funding-rate)

## Historical comparison

The [historical run](../data/backtest.json) starts with 2,411 SOL and spends $10,000 monthly. It compares three policies over 681 daily closes through 30 November 2026. The app plans one six-month lock at a time, and the rolling policy models a team that renews the lock on each payday.

| Policy               | What it holds                                                                                                           | Payroll left on 30 November 2026 |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Unhedged SOL         | Sells SOL on each payday                                                                                                | 3.30 months                      |
| Upfront sale         | Keeps the next six months of payroll in USDC and tops it up each payday                                                 | 7.57 months                      |
| Rolling Phoenix lock | Closes the lot that locked each payday's payroll and opens a new lot to keep six months locked within the 1,000 SOL cap | 7.86 months                      |

With a 15 bps spot cost and a 3.5 bps perpetual taker cost, the upfront sale paid $420.63 in spot costs. The lock paid $260.58 in spot costs and $160.03 in perpetual fees, and received $3,961.59 in funding. Its spot costs are lower because the short's gains funded part of each payday. I applied Phoenix funding on the 365 UTC days through 30 November with complete hourly data and Binance funding on the earlier days. The [inputs](../data/history.json) retain the source on each row. The model treats spot and futures closes as equal and earns no interest on idle USDC. With 4% a year of interest on idle USDC in both policies, the upfront sale and the lock both end at 7.86 months.

I also started eleven 365-day comparisons 30 days apart ([window results](../data/backtest-windows.json), checked by `pnpm check:evidence`). The rolling lock ended 1.78 to 3.70 months ahead of the unhedged treasury, and between 0.03 months behind and 0.33 months ahead of the upfront sale. In the 365 days with Phoenix funding, the same model ended at 11.44 months for the lock, 11.18 months for the upfront sale and 8.62 months unhedged.

![Historical treasury runway](backtest.png)

## Payroll cash at different prices

The replay compares selling the same initial SOL at entry, selling it on payday, and selling it on payday while closing a matched short. All three use the same SOL quantity and a common spot and futures price. The price scenario shows balances before trading fees and lets the reader add funding owed.

In the recorded first slice, a 25% price drop gives $7,498.63 of spot proceeds and $2,499.57 of realized short gain before costs. The payday vote withdraws that gain to the vault, so the vault receives $9,998.20. Selling the same SOL upfront at the entry price gives $9,998.17 before costs. The 3-cent gap comes from rounding the short slice to whole Phoenix lots. In a rise, the same vote returns the short's loss to Phoenix from the larger sale. In the recorded run, SOL was lower at each payday than at the lock, and the votes withdrew $34.05 and $135.84 of realized gain. In the [rising-price run](../runs/2026-12-03T14-10-20.444Z-476999428.json), the votes returned $16.86 and $28.87 of realized loss to Phoenix, and the vault received $9,981.30 and $9,961.08. [Recorded run](../runs/2026-12-03T16-17-57.001Z-477035074.json)

```sh
pnpm history 2026-12-01
pnpm backtest
pnpm backtest --windows
pnpm census
pnpm payroll
node tools/vault-index.mjs
pnpm check:evidence
```
