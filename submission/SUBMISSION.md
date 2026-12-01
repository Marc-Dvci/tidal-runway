# Tidal Runway

**Project title**  
Tidal Runway: dollar payroll for teams that hold SOL

**Tagline**  
Lock a payroll budget in dollars from your Squads vault.

**Description**  
I built Tidal Runway for finance leads at Solana teams that hold their treasury in SOL and pay salaries in dollars. A Squads proposal posts SOL as collateral and opens a bounded Phoenix short. Each payday closes a slice and converts the released SOL into USDC for the vault. The dashboard shows the credited dollars, remaining hedge and transaction evidence.

In the recorded run, a three-of-five Squads vault locked a 12-month payroll plan, settled two monthly paydays and returned the remaining SOL at unlock. Every transaction executed against the mainnet programs and state on a local fork. Reproduce the run with no keys and no funds.

I built the planner, Squads integration, Phoenix order flow, Jupiter payday route, fork, static replay, tests and historical comparison during the hackathon. Open-source components include Phoenix Rise SDK, Squads v4 SDK, Surfpool and React.

**Track**  
Main track.

**Project evidence**  
[Recorded run](../runs/2026-12-01T15-15-44.802Z-476212647.json) · [Historical inputs and census](../docs/EVIDENCE.md)
