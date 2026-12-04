# Treasury evidence

## Squads vault census

The public Solana RPC returned 161,179 Squads v4 multisigs at finalized slot 476,214,096. I derived each default vault PDA and read its SOL balance in batches of 100. The [census](../data/census-2026-12-01.json) found 88 default vaults at or above 1,000 SOL, with a combined balance of 669,289.61 SOL. Their median balance was 2,410.97 SOL. The JSON includes the finalized slot range because the balance reads ran across multiple slots. [Solana RPC](https://solana.com/docs/rpc/http/getprogramaccounts) · [Squads source](https://github.com/Squads-Protocol/v4)

Binance's 19 January 2025 SOLUSDT candle reached $295.83 intraday and closed at $252.42. At that high, a 2,411 SOL treasury had a value of $713,246, or 71 months of a $10,000 payroll. At the $65.00 Phoenix mark of the recorded lock on 4 December 2026, the same balance had a value of $156,715, or 15 months. [Binance spot candles](https://developers.binance.com/en/docs/catalog/core-trading-spot-trading/api/rest-api/market) · [Recorded lock](../runs/2026-12-04T14-53-59.301Z-477414625.json)

Phoenix accepts up to 1,000 SOL of native SOL collateral per trader account. At the recorded lock, the exchange-wide headroom for native SOL collateral was 41,169 SOL. A six-month lock of a $10,000 payroll shorted 923.07 SOL and posted 461.53 SOL, half of it. Posting half lets one trader account hedge up to 2,000 SOL, so a twelve-month lock of the same payroll also fits. [Recorded market source](../runs/2026-12-04T14-53-59.301Z-477414625.json) · [Phoenix collateral](https://docs.phoenix.trade/phoenix/collateral-and-accounts/collateral)

## Stablecoin payments from the same vaults

I read the USDC, USDT, PYUSD and USDG history of the 88 vaults' associated token accounts for September, October and November 2026, up to 20 transactions per vault and month. In 23 vaults, at least one month had more transactions than the read, and 9 reached the 20,000-signature history cap, so these counts are lower bounds. At least twelve vaults sent stablecoins out in each of the three months, and at least 24 did so in at least one. At least six converted SOL into stablecoins: the transactions read show 2,511.11 SOL sold for $257,601.88. Four of the twelve monthly payers were among them. [Stablecoin activity](../data/payroll-2026-12-01.json) · [Script](../tools/payroll.mjs)

Among the monthly payers that also sold SOL, the vault closest to the census median held 2,025 SOL. It sent $10,080 in total to the same three recipients in each of the three months. It sold SOL for about two months of those payments at a time: 202.60 SOL for $20,178 of stablecoins in September and 255.50 SOL for $20,165 in November. The November sale took 26% more SOL for about the same dollars. A six-month lock lets a team in that position fix the dollars once and close one slice each payday.

The [vault index](../data/vault-index-2026-12-01.json) maps each of the 88 census vaults to its Squads multisig and lists the stablecoins it sent in each scanned month. `tools/vault-index.mjs` derives it from the census discovery file with no RPC, and `pnpm check:evidence` derives every vault from its multisig again and compares the payments with the scan. The replay uses it to read a census vault from its vault address and to start that vault's plan from its own monthly payments.

## Funding reserve

The planner read 8,736 hourly Phoenix SOL funding rates covering the 364 days before the lock. It replayed the six-month schedule from each day with complete hourly data, closing one slice a month. The 182 windows overlap, so they describe one year of funding from 182 starting days. Of the 182 windows, 104 paid the short and 78 cost it. Applied to the locked notional, net funding ranged from a $444.29 cost at the 5th percentile to $1,516.54 of income at the 95th. The planner rounded that cost up to a reserve estimate of $444.30, and the recorded lock posted a $500 USDC buffer. The recorded run held the short across Phoenix's hourly funding updates, and the paydays settled $0.74, $0.62, $0.49, $0.37 and $0.25 on the first five paydays, and the last payday settled its funding with the close of funding to the short. [Funding windows](../engine/funding.ts) · [Phoenix funding](https://docs.phoenix.trade/phoenix/margin-and-risk/funding-rate)

## Posting half of the hedged SOL

The recorded lock posted half of the hedged SOL and kept the other half in the vault. Phoenix returns posted SOL only once it backs the whole open short, so the first three paydays sold the SOL the vault kept and the upside threshold rose from $105.62 (1.62 times the entry) at the lock to $121.45 (1.87 times), $156.50 (2.41 times) and $299.74 (4.61 times). The lock posted half of the short rounded down to whole lots, 461.53 of 923.07 SOL, so the third payday also took back 0.01 SOL, and the last three each took back 153.84 SOL. The top-up price was $85.30, halfway from the entry to the threshold, and a top-up would have moved the threshold to $297.38 (4.57 times the entry).

`pnpm backtest --top-ups` replays a six-month lock of a $10,000 payroll from every day with six whole months of SOL daily highs, from 19 January 2025 to 30 November 2026, with the recorded market's spot weight, maintenance factor and leverage. [Top-up windows](../data/topup-windows.json), checked by `pnpm check:evidence`:

| Posted share and release rule              | Windows | Reached the top-up price | Reached the threshold with no top-up |
| ------------------------------------------ | ------- | ------------------------ | ------------------------------------ |
| All of the hedged SOL                      | 497     | 0                        | 0                                    |
| Half, kept SOL sold first (the app's rule) | 497     | 79                       | 0                                    |
| Half, posted SOL released in proportion    | 497     | 243                      | 92                                   |

With a top-up on the day the high reached the top-up price, no window reached the threshold under either rule.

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

In the recorded first slice, a 25% price drop gives $7,506.97 of spot proceeds and $2,502.32 of realized short gain before costs. The payday vote withdraws that gain to the vault, so the vault receives $10,009.30, the same as selling that SOL upfront at the entry price. In a rise, the same vote returns the short's loss to Phoenix from the larger sale. In the recorded run, SOL was lower at each payday than at the lock, and all six payday votes withdrew $17.86 to $481.08 of short gain to the vault. Each vote valued the buy-back at its limit price, so what the fills realized beyond that bound stayed in the Phoenix quote balance and came back with the buffer release. In the [rising-price run](../runs/2026-12-03T14-10-20.444Z-476999428.json) of 3 December, which posted all the hedged SOL, the votes returned $16.86 and $28.87 of realized loss to Phoenix, and the vault received $9,981.30 and $9,961.08. [Recorded run](../runs/2026-12-04T14-53-59.301Z-477414625.json)

```sh
pnpm history 2026-12-01
pnpm backtest
pnpm backtest --windows
pnpm census
pnpm payroll
node tools/vault-index.mjs
pnpm check:evidence
```
