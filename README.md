# Tidal Runway

![Tidal Runway treasury runway](web/public/cover.png)

**Tidal Runway helps Solana teams fund dollar payroll with a Phoenix hedge controlled by their Squads vault.**

Before building on Solana I studied corporate finance and worked on audits of payment systems in a large European banking group.

|                  |                                                                |
| ---------------- | -------------------------------------------------------------- |
| Replay           | `docker compose --profile replay up demo`                      |
| Interactive fork | `docker compose up`                                            |
| Built with       | Phoenix Rise, Squads v4, Jupiter, Surfpool, React              |
| Recorded result  | $9,986.26 in USDC on each payday and 598.71 SOL back at unlock |

## For judges

| What the judges look for    | Evidence                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A real user and problem     | [Squads vault census and historical prices](docs/EVIDENCE.md)                                                          |
| An end-to-end demo          | [Recorded lock, two paydays and unlock](runs/2026-12-03T09-01-36.955Z-476913209.json)                                  |
| A reason to build on Solana | [Squads vault PDA as Phoenix authority](probe/RESULTS.md)                                                              |
| Quality of execution        | [50 labeled cases](engine/cases), [property tests](engine/planner.test.ts) and [program tests](chain/litesvm.test.mjs) |

## See it work

| Calculate a lock                     | Approve the proposal                     | Stress the SOL mark                                |
| ------------------------------------ | ---------------------------------------- | -------------------------------------------------- |
| ![The lock planner](docs/wizard.gif) | ![Three Squads approvals](docs/vote.gif) | ![The locked and unhedged runway](docs/runway.gif) |

## The payroll problem

A team can hold its treasury in SOL and still owe payroll in dollars. I read the default vault of every Squads v4 multisig on mainnet. On 1 December 2026, 88 of them held at least 1,000 SOL, and the median balance was 2,411 SOL. At the 19 January 2025 Binance intraday high of $295.83, 2,411 SOL paid for 71 months of a $10,000 payroll. At the $66.81 Phoenix mark of the recorded lock, it paid for 16 months. [Census and prices](docs/EVIDENCE.md)

## How it works

![Tidal Runway transaction flow](docs/architecture.png)

The demo team holds the census median of 2,411 SOL and pays $10,000 a month. The planner sizes the short, walks the Phoenix book and sets a price floor before the vote. When Phoenix's SOL collateral capacity binds, it offers the same payroll over a shorter tenor and a smaller payroll over the same tenor. A payday closes a slice, withdraws native SOL and swaps it to USDC in one vote. The dashboard separates the spendable vault credit from the change in Phoenix quote collateral. A second vote can release eligible payday gains while preserving the funding buffer. Unlock closes the short and returns the remaining SOL.

| Integration | Use                                                                                |
| ----------- | ---------------------------------------------------------------------------------- |
| Phoenix     | The vault owns the trader, posts native SOL and signs bounded SOL perpetual orders |
| Squads      | The demo team uses three approvals for each vault action                           |
| Jupiter     | The payday proposal converts its SOL slice to USDC through Whirlpool               |

The recorded vault locked six months of payroll. It posted 898.06 SOL and shorted the same quantity at an average of $66.81. Its first two paydays credited $9,986.26 each in USDC. Unlock returned 598.71 SOL and closed the position. [Recorded run](runs/2026-12-03T09-01-36.955Z-476913209.json)

Open Paydays to move SOL and stress funding. The replay shows the vault shortfall and the proceeds from selling the same SOL at entry. The lock and payday receipt links open the exact recorded transactions.

I replayed the same treasury and payroll over 681 daily SOL closes from 19 January 2025. A six-month rolling lock ended on 30 November 2026 with 7.26 months of payroll. The unhedged treasury ended with 3.30 months. [Historical comparison](docs/EVIDENCE.md#historical-comparison)

Every transaction in the recorded run executed against the mainnet programs and state on a local fork of mainnet.

## Verify it yourself

**Reproduce the run with no keys and no funds.**

```sh
docker compose up
```

Open [Tidal Runway locally](http://127.0.0.1:4173). Connect the demo team, set up a payroll plan and sign each approval with the member selector. To view the recorded run on its own, run `docker compose --profile replay up demo` and open [the replay](http://127.0.0.1:4174).

On Windows with WSL, or on Linux, start the loopback Surfpool validator with the [fork command](docs/FORK.md). In a second terminal:

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm run:fork
pnpm verify:fork
pnpm coverage
pnpm check:evidence
```

The engine suite passes 83 tests, including all 50 prewritten cases. The decision core reports 100% line and branch coverage. Browser checks cover the replay and the interactive fork with axe. The LiteSVM test loads the deployed binaries to check vault signatures, slippage, oracle staleness and withdrawal authority.

## Claims and checks

| Claim                                             | Implementation                                                             | Check                                                                        |
| ------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| The whole short respects the approved price floor | [Planner](engine/planner.ts), [order builder](chain/phoenix.mjs)           | [Case score](engine/planner.test.ts), [program test](chain/litesvm.test.mjs) |
| The vault signs Phoenix operations                | [Squads integration](chain/fork.mjs)                                       | [Decoded fork probe](probe/receipt.json)                                     |
| The payday balance matches the receipt            | [Demo state reads](chain/demo.mjs)                                         | [Fork verifier](fork/verify.mjs)                                             |
| The evidence figures reproduce from their inputs  | [Historical runner](tools/backtest.mjs), [census script](tools/census.mjs) | [Evidence checker](tools/check-evidence.mjs)                                 |

[Risk math](docs/MATH.md) · [Fork setup](docs/FORK.md) · [MIT license](LICENSE)
