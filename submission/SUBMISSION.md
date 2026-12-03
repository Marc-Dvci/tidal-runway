# Tidal Runway

**Project title**  
Tidal Runway: dollar payroll for teams that hold SOL

**Tagline**  
Fund dollar payroll from a SOL treasury with a Squads-controlled Phoenix hedge.

**Description**  
I built Tidal Runway for finance leads at Solana teams that hold their treasury in SOL and pay salaries in dollars. On 1 December 2026, 88 Squads vaults held at least 1,000 SOL, and the median held 2,411 SOL. That balance paid for 71 months of a $10,000 payroll at the January 2025 high and 16 months at the Phoenix mark of my recorded lock.

A Squads proposal posts SOL as collateral and opens a bounded Phoenix short. Each payday closes a slice and converts the released SOL into USDC for the vault. The dashboard shows spendable USDC, Phoenix collateral and any payroll shortfall. When Phoenix's collateral capacity binds, the planner offers a shorter tenor or a smaller payroll.

In the recorded run, a three-of-five Squads vault holding the census median locked six months of a $10,000 payroll. It received $9,986.26 in USDC on each of two paydays and returned 598.71 SOL at unlock. The replay links the approvals and cash credits to their receipts. Reproduce the run with no keys and no funds.

I built the planner, Squads integration, Phoenix order flow, Jupiter payday route, fork, static replay, tests, vault census and historical comparison during the hackathon. Open-source components include Phoenix Rise SDK, Squads v4 SDK, Surfpool and React.

**Track**  
Main track.

**Project evidence**  
[Recorded run](../runs/2026-12-03T09-01-36.955Z-476913209.json) · [Census and historical comparison](../docs/EVIDENCE.md)
