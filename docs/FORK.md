# Reproduce a Tidal Runway run

The transactions run against the mainnet programs and account state on a loopback Surfpool validator. Members use fresh local test keys and the vault receives test balances through Surfpool. Use Node 24, pnpm 9 and Surfpool 1.8.0.

```sh
surfpool start --network mainnet --host 127.0.0.1 --port 18899 --ws-port 18900 --slot-time 650 --no-tui --no-studio --no-deploy --airdrop-amount 0
pnpm install --frozen-lockfile --ignore-scripts
pnpm run:fork
pnpm verify:fork
```

`pnpm run:fork` locks six months of payroll with half of the hedged SOL posted, runs the six paydays and releases the buffer, settling each step within seconds. To settle real Phoenix funding on the position, run `TIDAL_HOLD=funding pnpm run:fork`. The vault then holds the short until Phoenix starts its next hourly funding interval on mainnet before each payday, and the refreshed funding accumulator settles on each close. `TIDAL_RATIO` sets the posted share (default 0.5), `TIDAL_PAYDAYS` the number of paydays before an unlock vote closes the rest, and `TIDAL_TOPUP_AFTER=1` adds a top-up vote after the first payday.

The demo multisig has five voting members and a keeper with Squads' Initiate and Execute permissions. The keeper creates every proposal and executes it after three approvals; `pnpm verify:fork` checks its permissions and that it signed each payday execution. In the browser fork, the keeper executes a proposal as soon as the third member approves. `TIDAL_FORK_URL` points the run, the verifier and the browser fork at another loopback validator, so a browser session can use its own fork while a recorded run holds the default one.

In the recorded run, `RegisterTrader` creates the vault-owned trader and `OnboardTraderDelegated` activates it in the lock proposal; Phoenix logs that activation as `SetTraderCapability`. The fork setup provisions the vault's Phoenix onboarding permission with Surfpool's `surfnet_setAccount`. It uses the SDK's decoded risk authority, the documented permission PDA and the onboarding bit from the protocol SDK. The permission is test setup. Phoenix's deployed program verifies every instruction and Squads verifies every approval. [Trader onboarding](https://docs.phoenix.trade/sdk/register) · [Surfpool cheatcodes](https://solana.com/developers/docs/tools/surfpool/rpc/cheatcodes)

The demonstration clock uses Surfpool's `absoluteSlotAt` to advance the payday date and follow the current mainnet slot. Each step reads the mark account from mainnet. The demo also refreshes the SOL book and spline accounts before lock and the scheduled closes, and refreshes the Whirlpool pool before each swap. The clock date in a receipt is the team's payday date. The execution market is the mainnet state captured on the day of the run. [Surfpool clock arguments](https://github.com/solana-foundation/surfpool/blob/v1.8.0/crates/sdk/src/cheatcodes/mod.rs)

The optional G5 probe accepts a prior account snapshot file. With no file it captures a snapshot and lets it age by 1,850 mainnet slots before exercising the stale check. The probe refreshes the three market accounts, then sends a new bounded order. `pnpm probe` writes its evidence to `.tidal/`.

The browser fork runs on loopback. `TIDAL_FORK=1` enables its local signing API. When Phoenix refuses a fill outside the approved price, the proposal stays approved and **Execute again** runs it on a refreshed book under a new receipt label. The replay builds as a static site and prices the recorded position with a fresh Phoenix mark when available. The **Connect** screen reads the default vault of a Squads v4 multisig, or of a census vault given by its vault address, via a public Solana RPC. It displays the threshold, members, SOL, USDC, Phoenix trader address and, for a census vault, the stablecoins it sent each month. **Plan this vault's runway** prices the plan on Phoenix's live order book with the recorded market's risk parameters.

On Windows PowerShell, start the interactive frontend in a second terminal with:

```powershell
$env:TIDAL_FORK = '1'
pnpm dev
```

On Linux, use `TIDAL_FORK=1 pnpm dev`. For the offline program tests on Linux or WSL, run `pnpm fixture:svm` to capture the deployed program bytes and current accounts via read-only RPC, then `pnpm test:svm`. The test restores the captured clock and last-restart-slot sysvars, checks the program hashes, and executes the vault transactions with signature verification enabled.

For integrations with existing Squads vaults, Phoenix documents a no-referral registration route for off-curve trader authorities. The vault can be the trader authority and a payer signs the registration transaction. Check the vault index, payer, trader account and member permissions before handing off an integration. [Phoenix trader onboarding](https://docs.phoenix.trade/sdk/register)
