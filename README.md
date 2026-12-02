# Tidal Runway

![Tidal Runway treasury runway](web/public/cover.png)

**Tidal Runway helps Solana teams fund dollar payroll with a Phoenix hedge controlled by their Squads vault.**

Before building on Solana I studied corporate finance and worked on audits of payment systems in a large European banking group.

|                  |                                                        |
| ---------------- | ------------------------------------------------------ |
| Replay           | `docker compose --profile replay up demo`              |
| Interactive fork | `docker compose up`                                    |
| Built with       | Phoenix Rise, Squads v4, Jupiter, Surfpool, React      |
| Recorded result  | Two monthly USDC credits and 685.30 SOL back at unlock |

## For judges

| What the judges look for    | Evidence                                                                                                               |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| A real user and problem     | [Squads census and historical prices](docs/EVIDENCE.md)                                                                |
| An end-to-end demo          | [Recorded lock, two paydays and unlock](runs/2026-12-01T15-15-44.802Z-476212647.json)                                  |
| A reason to build on Solana | [Squads vault PDA as Phoenix authority](probe/RESULTS.md)                                                              |
| Quality of execution        | [50 labeled cases](engine/cases), [property tests](engine/planner.test.ts) and [program tests](chain/litesvm.test.mjs) |

## See it work

| Calculate a lock                     | Approve the proposal                     | Stress the SOL mark                                |
| ------------------------------------ | ---------------------------------------- | -------------------------------------------------- |
| ![The lock planner](docs/wizard.gif) | ![Three Squads approvals](docs/vote.gif) | ![The locked and unhedged runway](docs/runway.gif) |

## The payroll problem

A team can hold its treasury in SOL and still owe payroll in dollars. At the 19 January 2025 Binance intraday high, 100,000 SOL was worth $29.58 million. At the Phoenix mark used for the recorded lock, the same balance was worth $7.30 million. I found 88 Squads default vaults with at least 1,000 SOL each. [Prices and census](docs/EVIDENCE.md)

## How it works

![Tidal Runway transaction flow](docs/architecture.png)

The planner sizes the short, walks the Phoenix book and sets a price floor before the vote. It offers a smaller plan when capacity is binding and shows the remaining budget gap. A payday closes a slice, withdraws native SOL and swaps it to USDC in one vote. The dashboard separates the spendable vault credit from the change in Phoenix quote collateral. A second vote can release eligible payday gains while preserving the funding buffer. Unlock closes the short and returns the remaining SOL.

| Integration | Use                                                                                |
| ----------- | ---------------------------------------------------------------------------------- |
| Phoenix     | The vault owns the trader, posts native SOL and signs bounded SOL perpetual orders |
| Squads      | The demo team uses three approvals for each vault action                           |
| Jupiter     | The payday proposal converts its SOL slice to USDC through Whirlpool               |

The recorded vault posted 822.36 SOL. Its first two paydays credited $4,994.79 each in USDC. Unlock returned 685.30 SOL and closed the position. [Recorded run](runs/2026-12-01T15-15-44.802Z-476212647.json)

Open Paydays to move SOL and stress funding. The replay shows the vault shortfall and the proceeds from selling the same SOL at entry. The lock and payday receipt links open the exact recorded transactions. [Price scenarios and historical comparisons](docs/EVIDENCE.md)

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

The engine suite passes 76 tests, including all 50 prewritten cases. The decision core reports 100% line and branch coverage. Browser checks cover the replay and the interactive fork with axe. The LiteSVM test loads the deployed binaries to check vault signatures, slippage, oracle staleness and withdrawal authority.

## Claims and checks

| Claim                                             | Implementation                                                             | Check                                                                        |
| ------------------------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| The whole short respects the approved price floor | [Planner](engine/planner.ts), [order builder](chain/phoenix.mjs)           | [Case score](engine/planner.test.ts), [program test](chain/litesvm.test.mjs) |
| The vault signs Phoenix operations                | [Squads integration](chain/fork.mjs)                                       | [Decoded fork probe](probe/receipt.json)                                     |
| The payday balance matches the receipt            | [Demo state reads](chain/demo.mjs)                                         | [Fork verifier](fork/verify.mjs)                                             |
| The evidence figures reproduce from their inputs  | [Historical runner](tools/backtest.mjs), [census script](tools/census.mjs) | [Evidence checker](tools/check-evidence.mjs)                                 |

[Risk math](docs/MATH.md) · [Fork setup](docs/FORK.md) · [MIT license](LICENSE)
