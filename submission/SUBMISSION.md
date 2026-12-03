# Tidal Runway

**Project title**  
Tidal Runway: dollar payroll for teams that hold SOL

**Tagline**  
Fund dollar payroll from a SOL treasury with a Squads-controlled Phoenix hedge.

**Description**  
I built Tidal Runway for finance leads at Solana teams that hold their treasury in SOL and pay salaries in dollars. On 1 December 2026, 88 Squads vaults held at least 1,000 SOL, and the median held 2,411 SOL. That balance paid for 71 months of a $10,000 payroll at the January 2025 high and 16 months at the Phoenix mark of my recorded lock. At least twelve of those vaults paid out stablecoins in each of the last three months. One, holding 2,025 SOL, paid the same three recipients $10,080 a month in total and needed 26% more SOL in November than in September to raise about the same dollars.

A Squads proposal posts SOL as collateral and opens a bounded Phoenix short. Each payday is one vote: it closes a slice, converts the released SOL into USDC and settles the slice's gain or loss with Phoenix, so the vault receives the locked dollars, less trading costs, whichever way SOL moved. The dashboard shows the vault's USDC, Phoenix collateral and any payroll shortfall. The planner sizes the USDC funding buffer from every six-month window in the last year of Phoenix funding, and offers a shorter tenor or a smaller payroll when Phoenix's 1,000 SOL per-trader collateral limit binds.

Before trading costs, the hedge locks the same dollars as selling SOL upfront and also earns funding whenever longs pay shorts. In the last year, 103 of 182 six-month windows paid the short. Over 681 daily closes since January 2025, renewing the lock on each payday ended with 7.86 months of payroll, an upfront sale with 7.57 and unhedged SOL with 3.30. With 4% a year of interest on idle USDC, the two locking choices end level, and Tidal Runway keeps the SOL under the team's multisig.

In the recorded run on a fork of mainnet, a three-of-five Squads vault created with the census median balance locked six months of a $10,000 payroll. The run held the short across Phoenix's hourly funding updates. SOL was lower at each payday than at the lock, so each payday vote withdrew the short's gain along with the sale: the vault received $9,970.77 and $9,971.71 in USDC, the short received $0.78 and $0.58 of funding, and unlock returned 581.47 SOL. In a second run, recorded while SOL was rising, each payday vote returned the short's loss to Phoenix and the vault still received $9,981.30 and $9,961.08. The live replay links the approvals and cash credits to their receipts. Reproduce the run with no keys and no funds.

I built the planner, Squads integration, Phoenix order flow, Jupiter payday route, fork, replay, tests, vault census and historical comparison during the hackathon. Open-source components include Phoenix Rise SDK, Squads v4 SDK, Surfpool and React.

**Links**  
GitHub: https://github.com/Marc-Dvci/tidal-runway  
Live replay: https://marc-dvci.github.io/tidal-runway/

**Track**  
Main track.

**Project evidence**  
[Recorded run](../runs/2026-12-03T16-17-57.001Z-477035074.json) · [Rising-price run](../runs/2026-12-03T14-10-20.444Z-476999428.json) · [Census, stablecoin payments, funding and historical comparison](../docs/EVIDENCE.md)
