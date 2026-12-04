# Tidal Runway

**Project title**  
Tidal Runway: dollar payroll for teams that hold SOL

**Tagline**  
Fund dollar payroll from a SOL treasury with a Squads-controlled Phoenix hedge.

**Description**  
I built Tidal Runway for finance leads at Solana teams that hold their treasury in SOL and pay salaries in dollars. On 1 December 2026, 88 Squads vaults held at least 1,000 SOL, and the median held 2,411 SOL. That balance paid for 71 months of a $10,000 payroll at the January 2025 intraday high and 15 months at the Phoenix mark of my recorded lock. At least twelve of those vaults paid out stablecoins in each of the last three months. One, holding 2,025 SOL, paid the same three recipients $10,080 a month in total and needed 26% more SOL in November than in September to raise about the same dollars.

An exporter fixes next year's revenue with a currency forward instead of selling it today. Tidal Runway builds that forward for a SOL treasury, inside its Squads vault. A Squads proposal opens a bounded Phoenix short and posts half of the hedged SOL as collateral; the other half stays in the vault. Each payday is one vote that a keeper proposes on its date and executes after three approvals. It buys back a slice of the short, sells that much SOL from the vault and settles the slice's gain or loss with Phoenix, so the vault receives the locked dollars, less trading costs. The keeper has Squads' propose and execute permissions and cannot vote; when Phoenix refuses a fill outside the approved price, it executes the same approved proposal again on a fresh book.

The first paydays sell the SOL the vault kept, and Phoenix returns posted SOL only once it backs the whole open short, so the upside threshold rises with each payday: from 1.62 times the entry in the recorded lock to 4.61 times after the third payday. If SOL reaches the top-up price first, halfway to the threshold, one vote posts the kept SOL. Over SOL's daily highs since January 2025, a lock posted this way reached the top-up price in 79 of 497 six-month windows and its threshold in none, even with no top-up. Posting half also doubles what one trader account can hedge under Phoenix's 1,000 SOL collateral limit: at the $65.00 mark of the recorded lock, the census vault that pays $10,080 a month can lock twelve months of it from SOL, against six when it posts all the hedged SOL.

The planner starts from the vault's own balances: its USDC pays the months it can while keeping the funding buffer, and the lock covers the rest of the runway from SOL. On the live replay, Plan a real Squads vault reads the default vault of any Squads multisig from mainnet with no wallet, starts a census vault from the stablecoins it sent each month, and prices the lock on Phoenix's live order book. On 4 December, one of the two vaults at the census median held 2,481 SOL and $125,518: the lock pays the next six months of a $10,000 payroll from SOL, and its USDC pays the twelve after them. The planner sizes the USDC funding buffer from every six-month window in the last year of Phoenix funding.

Before trading costs, the hedge locks the same dollars as selling SOL upfront, keeps the SOL with the vault until each payday and earns funding whenever longs pay shorts. In the last year, 104 of 182 six-month windows paid the short. Over 681 daily closes since January 2025, renewing the lock on each payday ended with 7.86 months of payroll, an upfront sale with 7.57 and unhedged SOL with 3.30. With 4% a year of interest on idle USDC, the two locking choices end level, and one unlock vote returns every SOL not yet sold. For Phoenix, a treasury hedge is a new kind of user: a steady short held for months, on the side that collects funding when longs pay.

In the recorded run on a fork of mainnet, a three-of-five Squads vault with a keeper, created with the census median balance, locked six months of a $10,000 payroll. The run held the short across Phoenix's hourly funding updates and executed all six paydays. The vault received $9,967.78 to $9,978.00 in USDC on each payday. SOL was lower at each payday than at the lock, so each vote also withdrew the short's gain, from $17.86 to $481.08, the first five paydays each settled funding paid to the short, from $0.74 to $0.25, and the last three paydays took back the posted SOL. Phoenix refused the first fill of the lock and of the sixth payday outside their limits, and the keeper executed each approved proposal again. A second run exercised the top-up vote. A third, recorded on 3 December while SOL was rising, returned the short's loss to Phoenix on each payday, and Phoenix refused eight fills outside the approved price before the same approved proposal executed on the ninth. The live replay opens the receipt behind each approval and cash credit. Reproduce the runs with no keys and no funds.

I built the runway planner, posted-share and payday release rules, top-up, keeper, Squads integration, Phoenix order flow, Jupiter payday route, fork, replay, mainnet vault reader, tests, vault census, payment scan and historical comparisons during the hackathon. Open-source components include Phoenix Rise SDK, Squads v4 SDK, Surfpool and React.

**Links**  
GitHub: https://github.com/Marc-Dvci/tidal-runway  
Live replay: https://marc-dvci.github.io/tidal-runway/  
Pitch video: https://youtu.be/lutEzfJ_hy8  
Technical video: https://youtu.be/4WSoOmIl6bo

**Track**  
Main track.

**Project evidence**  
[Recorded run](https://github.com/Marc-Dvci/tidal-runway/blob/main/runs/2026-12-04T14-53-59.301Z-477414625.json) · [Top-up run](https://github.com/Marc-Dvci/tidal-runway/blob/main/runs/2026-12-04T14-52-42.299Z-477414261.json) · [Rising-price run](https://github.com/Marc-Dvci/tidal-runway/blob/main/runs/2026-12-03T14-10-20.444Z-476999428.json) · [Census, stablecoin payments, funding, top-up windows and historical comparison](https://github.com/Marc-Dvci/tidal-runway/blob/main/docs/EVIDENCE.md)
