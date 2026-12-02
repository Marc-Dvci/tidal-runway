# Tidal Runway

**Project title**  
Tidal Runway: dollar payroll for teams that hold SOL

**Tagline**  
Fund dollar payroll from a SOL treasury with a Squads-controlled Phoenix hedge.

**Description**  
I built Tidal Runway for finance leads at Solana teams that hold their treasury in SOL and pay salaries in dollars. A Squads proposal posts SOL as collateral and opens a bounded Phoenix short. Each payday closes a slice and converts the released SOL into USDC for the vault. The dashboard shows spendable USDC, Phoenix collateral and any payroll shortfall. A second vote can release eligible gains from Phoenix.

In the recorded run, a three-of-five Squads vault opened a 12-month hedge, received $4,994.79 in USDC on each of two paydays, and returned 685.30 SOL at unlock. The replay links the approvals and cash credits to their receipts. Move the SOL price to compare monthly cash and Phoenix collateral with selling the same SOL upfront. Reproduce the run with no keys and no funds.

I built the planner, Squads integration, Phoenix order flow, Jupiter payday route, fork, static replay, tests and historical comparison during the hackathon. Open-source components include Phoenix Rise SDK, Squads v4 SDK, Surfpool and React.

**Track**  
Main track.

**Project evidence**  
[Recorded run](../runs/2026-12-01T15-15-44.802Z-476212647.json) · [Historical inputs and census](../docs/EVIDENCE.md)
