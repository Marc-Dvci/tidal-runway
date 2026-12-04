# Tidal Runway

![Tidal Runway treasury runway](web/public/cover.png)

[![Checks](https://github.com/Marc-Dvci/tidal-runway/actions/workflows/checks.yml/badge.svg)](https://github.com/Marc-Dvci/tidal-runway/actions/workflows/checks.yml)

**Tidal Runway helps Solana teams fund dollar payroll with a Phoenix hedge controlled by their Squads vault.**

An exporter fixes next year's revenue with a currency forward instead of selling it today. Tidal Runway builds that forward for a SOL treasury: the vault's own Phoenix short fixes the dollars of each payday, and the SOL stays in a trader account the vault owns.

|                  |                                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Live replay      | [marc-dvci.github.io/tidal-runway](https://marc-dvci.github.io/tidal-runway/)                               |
| Your own vault   | **Plan a real Squads vault** reads any multisig from mainnet and plans its runway on Phoenix's live book    |
| Interactive fork | `docker compose up`                                                                                         |
| Built with       | Phoenix Rise, Squads v4, Jupiter, Surfpool, React                                                           |
| Run on a fork    | $9,970.77 and $9,971.71 in USDC on two paydays, each settled in one vote, and 581.47 SOL returned at unlock |

## For judges

| What the judges look for    | Evidence                                                                                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A real user and problem     | [Squads vault census, stablecoin payments and historical prices](docs/EVIDENCE.md)                                                                                                                              |
| An end-to-end demo          | [Recorded lock, two paydays and unlock](runs/2026-12-03T16-17-57.001Z-477035074.json)                                                                                                                           |
| A reason to build on Solana | [Squads vault PDA as Phoenix authority](probe/RESULTS.md)                                                                                                                                                       |
| Quality of execution        | [50 labeled cases](engine/cases) committed [before the planner](https://github.com/Marc-Dvci/tidal-runway/commit/2f54472), [property tests](engine/planner.test.ts) and [program tests](chain/litesvm.test.mjs) |

## See it work

| Plan a real vault                                 | Approve the proposal                     | Stress the SOL mark                                |
| ------------------------------------------------- | ---------------------------------------- | -------------------------------------------------- |
| ![A mainnet vault's runway plan](docs/wizard.gif) | ![Three Squads approvals](docs/vote.gif) | ![The locked and unhedged runway](docs/runway.gif) |

## The payroll problem

A team can hold its treasury in SOL and still owe payroll in dollars. I read the default vault of every Squads v4 multisig on mainnet. On 1 December 2026, 88 of them held at least 1,000 SOL, and the median balance was 2,411 SOL. At the 19 January 2025 Binance intraday high of $295.83, 2,411 SOL paid for 71 months of a $10,000 payroll. At the $68.79 Phoenix mark of the recorded lock, it paid for 16 months.

At least twelve of the 88 vaults sent stablecoins out in each of September, October and November 2026. One of them held 2,025 SOL and paid the same three recipients $10,080 every month. It sold 202.60 SOL for $20,178 in September and needed 255.50 SOL for $20,165 in November. [Census, stablecoin payments and prices](docs/EVIDENCE.md)

Before building on Solana I studied corporate finance and worked on audits of payment systems in a large European banking group.

## How it works

![Tidal Runway transaction flow](docs/architecture.png)

The planner starts from the vault's balances. The vault's USDC pays the whole months it can while keeping the funding buffer, and the lock covers the rest of the runway from SOL. It sizes the short, walks the Phoenix book and sets a price floor before the vote. When the collateral limit binds, it offers the same payroll over fewer locked months. It replays the last year of hourly Phoenix funding over every window of the locked months and sizes the USDC buffer to the 5th-percentile cost.

**Plan a real Squads vault** on the replay reads a vault from mainnet with no wallet: paste a multisig address, or a vault address from the census, or pick the census vault that paid $10,080 every month. The planner starts from the stablecoins that vault sent and prices the lock on Phoenix's live order book. On 4 December 2026, one of the two vaults at the census median held 2,481 SOL and $125,518 in USDC. The lock pays the next six months of a $10,000 payroll from SOL, and its USDC pays the twelve after them: an 18-month dollar runway.

The demo team is a three-of-five Squads vault that the fork creates with the census median of 2,411 SOL, and it pays $10,000 a month. Its USDC covers less than a month, so the lock covers all six months. Phoenix accepts up to 1,000 SOL of native SOL collateral per trader account, so six months of that payroll fit one trader account.

A payday is one vote. It buys back a slice of the short at a limit just above the mid, 10 bps by default and shown as the plan's price tolerance, which the current asks must fill in full, withdraws the matching native SOL and swaps it to USDC. In the same vote, the vault withdraws the slice's realized gain from Phoenix when SOL fell, or returns the realized loss from the larger sale when SOL rose. The vault receives the slice's locked dollars, less trading costs, at any SOL price up to the plan's estimated upside threshold ($315.05 in the recorded run, 4.58 times the entry price), and funding settles against the USDC buffer. Unlock closes the short and returns the remaining SOL.

| Integration | Use                                                                                |
| ----------- | ---------------------------------------------------------------------------------- |
| Phoenix     | The vault owns the trader, posts native SOL and signs bounded SOL perpetual orders |
| Squads      | The demo team uses three approvals for each vault action                           |
| Jupiter     | The payday proposal converts its SOL slice to USDC through Whirlpool               |

The recorded vault locked six months of payroll with a $500 USDC buffer. It posted 872.21 SOL and shorted the same quantity at an average of $68.78. The run held the short across Phoenix's hourly funding updates and executed each payday at the next hour's mainnet price, with the fork clock set to the payday date. Each payday vote settled the funding that Phoenix's hourly updates had paid the short since the previous checkpoint, $0.78 and then $0.58. SOL was lower at each payday than at the lock, so each payday vote withdrew the short's gain to the vault, $34.05 and then $135.84. The vault received $9,970.77 and $9,971.71 in USDC. Unlock returned 581.47 SOL and closed the position, and a final vote returned the $1,062.79 quote balance to the vault. [Recorded run](runs/2026-12-03T16-17-57.001Z-477035074.json)

An earlier run on the same day recorded the loss path while SOL was rising. Each payday vote returned the short's realized loss to Phoenix from the larger sale, $16.86 and then $28.87, and the vault received $9,981.30 and $9,961.08. Phoenix refused eight buy-back attempts that could not fill inside the approved limit, and the same approved proposal executed on the ninth. In the app, a refused fill leaves the proposal approved, and the team executes it again with one click once the book is back inside the limit. [Rising-price run](runs/2026-12-03T14-10-20.444Z-476999428.json)

## Why hedge instead of selling

A team can also lock six months of payroll by selling SOL for USDC today, as an exporter could sell next year's revenue in advance. Treasurers use a forward instead: the dollars are fixed, and the asset stays on the balance sheet until each payment falls due. Before trading costs, both choices protect the same dollars. Each payday vote delivers the entry value of its slice to the vault before costs, so the replay's first-payday scenario shows the same $9,998 for the hedge and for an upfront sale at every SOL price. The hedge keeps the SOL in a trader account the vault owns, earns funding whenever longs pay shorts, and ends with one unlock vote.

For Phoenix, a treasury hedge is a steady short held for months: the side that collects funding when longs pay, from a user who is not a trader.

In the last 364 days of Phoenix funding, 103 of the 182 overlapping six-month windows paid this short. Net funding ranged from a $444.16 cost at the 5th percentile to $1,517.19 of income at the 95th, and the $500 buffer covers that cost. Over 681 daily SOL closes from 19 January 2025, renewing the six-month lock on each payday ended with 7.86 months of payroll, an upfront sale of the same payroll with 7.57 months and the unhedged treasury with 3.30. With 4% a year of interest on the upfront sale's idle USDC, the two locking choices end level. Tidal Runway matches that outcome while the SOL stays in a trader account the vault controls, ready to return with one unlock vote. [Historical comparison](docs/EVIDENCE.md#historical-comparison)

Every transaction in the recorded run executed against the deployed mainnet programs on a local fork of mainnet.

## Verify it yourself

**Reproduce the run with no keys and no funds.**

```sh
docker compose up
```

Open [Tidal Runway locally](http://127.0.0.1:4173). Connect the demo team, set up a payroll plan and sign each approval with the member selector. To serve the recorded run on its own, run `docker compose --profile replay up demo` and open [the local replay](http://127.0.0.1:4174).

On Windows with WSL, or on Linux, start the loopback Surfpool validator with the [fork command](docs/FORK.md). In a second terminal:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run:fork
pnpm verify:fork
pnpm coverage
pnpm check:evidence
```

The engine suite passes 102 tests, including all 50 prewritten cases and property tests of the runway split. The planner, funding and payday settlement modules report 100% line and branch coverage, and each CI run writes the totals to its job summary. Browser checks cover the replay, a census vault's runway plan and the interactive fork with axe. The LiteSVM test loads the deployed binaries to check vault approvals, the price floor, oracle staleness and delegated withdrawal.

## Claims and checks

| Claim                                              | Implementation                                                                                     | Check                                                                            |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| The whole short respects the approved price floor  | [Planner](engine/planner.ts), [order builder](chain/phoenix.mjs)                                   | [Case score](engine/planner.test.ts), [program test](chain/litesvm.test.mjs)     |
| The vault signs Phoenix operations                 | [Squads integration](chain/fork.mjs)                                                               | [Decoded fork probe](probe/receipt.json)                                         |
| USDC pays what it can and the lock covers the rest | [Runway planner](engine/planner.ts), [vault reader](chain/vault.ts)                                | [Runway tests](engine/runway.test.ts), [browser test](web/tests/replay.spec.mjs) |
| A census vault opens with its own payments         | [Vault index](tools/vault-index.mjs)                                                               | [Evidence checker](tools/check-evidence.mjs)                                     |
| The payday balance matches the receipt             | [Demo state reads](chain/demo.mjs)                                                                 | [Fork verifier](fork/verify.mjs)                                                 |
| A payday settles the short's PnL in the same vote  | [Payday settlement](engine/payday.ts)                                                              | [Settlement tests](engine/payday.test.ts)                                        |
| The funding reserve covers the 5th percentile      | [Funding windows](engine/funding.ts)                                                               | [Funding tests](engine/funding.test.ts)                                          |
| The evidence figures reproduce from their inputs   | [Historical runner](tools/backtest.mjs), [census](tools/census.mjs), [payments](tools/payroll.mjs) | [Evidence checker](tools/check-evidence.mjs)                                     |

[Risk math](docs/MATH.md) · [Fork setup](docs/FORK.md) · [MIT license](LICENSE)
