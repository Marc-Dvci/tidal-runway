# Tidal Runway

[![Watch the Tidal Runway pitch film (2:57)](docs/film-thumbnail.jpg)](https://youtu.be/lutEzfJ_hy8)

[![Checks](https://github.com/Marc-Dvci/tidal-runway/actions/workflows/checks.yml/badge.svg)](https://github.com/Marc-Dvci/tidal-runway/actions/workflows/checks.yml)

**Tidal Runway helps Solana teams fund dollar payroll with a Phoenix hedge controlled by their Squads vault.**

An exporter fixes next year's revenue with a currency forward instead of selling it today. Tidal Runway builds that forward for a SOL treasury: the vault's own Phoenix short fixes the dollars of each payday, half of the hedged SOL backs the short at Phoenix, and the other half stays in the vault until its payday.

|                  |                                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Pitch film       | [2:57 on YouTube](https://youtu.be/lutEzfJ_hy8)                                                                        |
| Technical film   | [3:48 on YouTube](https://youtu.be/4WSoOmIl6bo), a walkthrough of the code and the recorded run                        |
| Live replay      | [marc-dvci.github.io/tidal-runway](https://marc-dvci.github.io/tidal-runway/)                                          |
| Your own vault   | **Plan a real Squads vault** reads a multisig's default vault from mainnet and plans its runway on Phoenix's live book |
| Interactive fork | `docker compose up`                                                                                                    |
| Built with       | Phoenix Rise, Squads v4, Jupiter, Surfpool, React                                                                      |
| Run on a fork    | Six paydays of $9,967.78 to $9,978.00 in USDC, each settled in one vote that a keeper executed                         |

## For judges

| What the judges look for    | Evidence                                                                                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A real user and problem     | [Squads vault census, stablecoin payments and historical prices](docs/EVIDENCE.md)                                                                                                                              |
| An end-to-end demo          | [Recorded lock and six paydays](runs/2026-12-04T14-53-59.301Z-477414625.json)                                                                                                                                   |
| A reason to build on Solana | [Squads vault PDA as Phoenix authority](probe/RESULTS.md)                                                                                                                                                       |
| Quality of execution        | [50 labeled cases](engine/cases) committed [before the planner](https://github.com/Marc-Dvci/tidal-runway/commit/2f54472), [property tests](engine/planner.test.ts) and [program tests](chain/litesvm.test.mjs) |

## See it work

| Plan a real vault                                 | Approve the proposal                     | Stress the SOL mark                                |
| ------------------------------------------------- | ---------------------------------------- | -------------------------------------------------- |
| ![A mainnet vault's runway plan](docs/wizard.gif) | ![Three Squads approvals](docs/vote.gif) | ![The locked and unhedged runway](docs/runway.gif) |

## The payroll problem

A team can hold its treasury in SOL and still owe payroll in dollars. I read the default vault of every Squads v4 multisig on mainnet. On 1 December 2026, 88 of them held at least 1,000 SOL, and the median balance was 2,411 SOL. At the 19 January 2025 Binance intraday high of $295.83, 2,411 SOL paid for 71 months of a $10,000 payroll. At the $65.00 Phoenix mark of the recorded lock, it paid for 15 months.

At least twelve of the 88 vaults sent stablecoins out in each of September, October and November 2026. One of them held 2,025 SOL and paid the same three recipients $10,080 every month. It sold 202.60 SOL for $20,178 in September and needed 255.50 SOL for $20,165 in November. [Census, stablecoin payments and prices](docs/EVIDENCE.md)

Before building on Solana I studied corporate finance and worked on audits of payment systems in a large European banking group.

## How it works

![Tidal Runway transaction flow](docs/architecture.png)

The planner starts from the vault's balances. The vault's USDC pays the whole months it can while keeping the funding buffer, and the lock covers the rest of the runway from SOL. It sizes the short, walks the Phoenix book and sets a price floor before the vote. It replays the last year of hourly Phoenix funding over every window of the locked months and sizes the USDC buffer to the 5th-percentile cost.

The lock posts half of the hedged SOL to Phoenix as collateral and keeps the other half in the vault. Each payday sells the SOL of the slice it buys back, and Phoenix returns posted SOL only once the posted SOL backs the whole open short. The first paydays therefore sell the SOL the vault kept, and the upside threshold rises after each one: in the recorded lock, from $105.62 (1.62 times the entry) to $121.45 (1.87 times), $156.50 (2.41 times) and then $299.74 (4.61 times) after the third payday. If SOL reaches the top-up price first, halfway from the entry to the threshold ($85.30 in the recorded lock), one vote posts the kept SOL and the threshold moves to $297.38 (4.57 times the entry). Over SOL's daily highs from January 2025 to November 2026, a six-month lock posted this way reached the top-up price in 79 of 497 windows and reached its threshold in none, even with no top-up. Releasing the posted SOL in proportion instead would have reached the threshold in 92 windows without a top-up. [Top-up windows](data/topup-windows.json)

Posting half of the hedged SOL also doubles what one trader account can hedge under Phoenix's limit of 1,000 SOL of native collateral. When the limit binds, the planner offers the same payroll over fewer locked months.

**Plan a real Squads vault** on the replay reads a multisig's default vault from mainnet with no wallet: paste a multisig address, or a vault address from the census, or pick the census vault that paid $10,080 every month. The planner starts from the stablecoins that vault sent and prices the lock on Phoenix's live order book. On 4 December 2026, one of the two vaults at the census median held 2,481 SOL and $125,518 in USDC. The lock pays the next six months of a $10,000 payroll from SOL, and its USDC pays the twelve after them: an 18-month dollar runway. At the $65.00 mark of the recorded lock, the census vault that pays $10,080 a month can lock twelve months from SOL in one trader account, against six when it posts all the hedged SOL.

The demo team is a three-of-five Squads vault that the fork creates with the census median of 2,411 SOL, and it pays $10,000 a month. Its USDC covers less than a month, so the lock covers all six months. A sixth member, the keeper, has Squads' propose and execute permissions and no vote. It proposes each payday on its date and executes it once three members approve. When Phoenix refuses a fill outside the approved price, the proposal stays approved and the keeper executes it again on a fresh book, with no new vote. The [program test](chain/litesvm.test.mjs) shows Squads refusing the keeper's approval.

A payday is one vote. It buys back a slice of the short at a limit just above the mid, 10 bps by default and shown as the plan's price tolerance, which the current asks must fill in full, and swaps the slice's SOL from the vault to USDC. In the same vote, the vault withdraws the slice's realized gain from Phoenix when SOL fell, or returns the realized loss from the larger sale when SOL rose, and then takes back the posted SOL the rest of the short no longer needs. The vault receives the slice's locked dollars, less trading costs, at any SOL price below the threshold, and funding settles against the USDC buffer.

| Integration | Use                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------- |
| Phoenix     | The vault owns the trader, posts native SOL and signs bounded SOL perpetual orders        |
| Squads      | Three members approve each vault action; the keeper proposes and executes but cannot vote |
| Jupiter     | The payday proposal converts the slice's SOL to USDC through Whirlpool                    |

The recorded vault locked six months of payroll with a $500 USDC buffer. It shorted 923.07 SOL at an average of $65.06, posted 461.53 SOL and kept 461.54 SOL in the vault. The run held the short across Phoenix's hourly funding updates and executed each payday at the next hour's mainnet price, with the fork clock set to the payday date. The vault received $9,972.81, $9,978.00, $9,975.05, $9,968.79, $9,967.78 and $9,971.92 in USDC. SOL was lower at each payday than at the lock, so all six votes withdrew short gain to the vault, from $17.86 to $481.08. Each vote valued the buy-back at its limit price, and what the fills realized beyond that bound stayed in the Phoenix quote balance until the buffer release. The first five paydays settled $0.74, $0.62, $0.49, $0.37 and $0.25 of funding to the short, and the last settled its funding with the close. The first three paydays sold the SOL the vault kept, the third also taking back 0.01 SOL because the posted half was rounded down to whole lots, and the last three each took back 153.84 SOL of posted SOL. Phoenix refused the first fill of the lock and of the sixth payday outside their limits, and the keeper executed each approved proposal again. A final vote returned the $515.91 quote balance to the vault. [Recorded run](runs/2026-12-04T14-53-59.301Z-477414625.json)

A second run on the same day exercised the top-up: after the first payday, one vote posted the 307.36 SOL the vault kept for the open short, and the five remaining paydays each took back their own slice. [Top-up run](runs/2026-12-04T14-52-42.299Z-477414261.json) An earlier run on 3 December, which posted all the hedged SOL, recorded the loss path while SOL was rising: each payday vote returned the short's realized loss to Phoenix from the larger sale, $16.86 and then $28.87, and Phoenix refused eight buy-back attempts outside the approved limit before the same approved proposal executed on the ninth. [Rising-price run](runs/2026-12-03T14-10-20.444Z-476999428.json)

## Why hedge instead of selling

A team can also lock six months of payroll by selling SOL for USDC today, as an exporter could sell next year's revenue in advance. Treasurers use a forward instead: the dollars are fixed, and the asset stays on the balance sheet until each payment falls due. Before trading costs, both choices protect the same dollars. Each payday vote delivers the entry value of its slice to the vault before costs, so the replay's first-payday scenario shows the same $10,009.30 for the hedge and for an upfront sale at every SOL price it offers, from 60% below to 60% above the entry. The hedge keeps half of the hedged SOL in the vault and the other half in a trader account the vault owns, earns funding whenever longs pay shorts, and one unlock vote returns every SOL not yet sold.

For Phoenix, a treasury hedge is a steady short held for months: the side that collects funding when longs pay, from a user who is not a trader.

In the last 364 days of Phoenix funding, 104 of the 182 overlapping six-month windows paid this short. Net funding ranged from a $444.29 cost at the 5th percentile to $1,516.54 of income at the 95th, and the $500 buffer covers that cost. Over 681 daily SOL closes from 19 January 2025, renewing the six-month lock on each payday ended with 7.86 months of payroll, an upfront sale of the same payroll with 7.57 months and the unhedged treasury with 3.30. With 4% a year of interest on idle USDC in both policies, the two locking choices end level. Tidal Runway matches that outcome while the SOL stays with the vault until each payday. [Historical comparison](docs/EVIDENCE.md#historical-comparison)

Every transaction in the recorded runs executed against the deployed mainnet programs on a local fork of mainnet.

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

The engine suite passes 106 tests, including all 50 prewritten cases and property tests of the runway split, the payday release and the top-up price. The three engine modules, planner, funding and payday settlement, report 100% line and branch coverage, and each CI run writes the totals to its job summary. Browser checks cover the replay, a census vault's runway plan and the interactive fork with axe, including a top-up. The LiteSVM test loads the deployed binaries to check vault approvals, the keeper's role, the price floor, oracle staleness and delegated withdrawal.

## Claims and checks

| Claim                                                | Implementation                                                                                     | Check                                                                                 |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The whole short respects the approved price floor    | [Planner](engine/planner.ts), [order builder](chain/phoenix.mjs)                                   | [Case score](engine/planner.test.ts), [program test](chain/litesvm.test.mjs)          |
| The vault signs Phoenix operations                   | [Squads integration](chain/fork.mjs)                                                               | [Decoded fork probe](probe/receipt.json)                                              |
| The keeper proposes and executes but cannot vote     | [Squads members](chain/fork.mjs)                                                                   | [Program test](chain/litesvm.test.mjs), [fork verifier](fork/verify.mjs)              |
| USDC pays what it can and the lock covers the rest   | [Runway planner](engine/planner.ts), [vault reader](chain/vault.ts)                                | [Runway tests](engine/runway.test.ts), [browser test](web/tests/replay.spec.mjs)      |
| Paydays sell the kept SOL first and release the rest | [Payday release](engine/payday.ts)                                                                 | [Planner tests](engine/planner.test.ts), [evidence checker](tools/check-evidence.mjs) |
| A census vault opens with its own payments           | [Vault index](tools/vault-index.mjs)                                                               | [Evidence checker](tools/check-evidence.mjs)                                          |
| The payday balance matches the receipt               | [Demo state reads](chain/demo.mjs)                                                                 | [Fork verifier](fork/verify.mjs)                                                      |
| A payday settles the short's PnL in the same vote    | [Payday settlement](engine/payday.ts)                                                              | [Settlement tests](engine/payday.test.ts)                                             |
| The funding reserve covers the 5th percentile        | [Funding windows](engine/funding.ts)                                                               | [Funding tests](engine/funding.test.ts)                                               |
| The evidence figures reproduce from their inputs     | [Historical runner](tools/backtest.mjs), [census](tools/census.mjs), [payments](tools/payroll.mjs) | [Evidence checker](tools/check-evidence.mjs)                                          |

[Risk math](docs/MATH.md) · [Fork setup](docs/FORK.md) · [MIT license](LICENSE)
