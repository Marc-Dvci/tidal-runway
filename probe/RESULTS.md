# Phoenix and Squads integration probe

The five gates passed on Surfpool 1.8.0 on 1 December 2026. The [receipts](receipt.json) include signatures, slots, program logs and decoded trader states. The [fork notes](../docs/FORK.md) describe the setup.

| Gate | Decoded result                                                                                                                         | Receipt label                                                     |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| G1   | A funded test signer placed and canceled a 0.10 SOL resting order                                                                      | `G1.wallet.place`, `G1.wallet.cancel`                             |
| G2   | `RegisterTrader` accepted the Squads vault PDA as authority. The registered account was frozen until `OnboardTraderDelegated` executed | `G2.vault.register.execute`, `G2.vault.activate`                  |
| G3   | The vault deposited 5 SOL, opened a 0.20 SOL short, bought back 0.10 SOL and withdrew 0.50 SOL to the vault                            | `G3.vault.*.execute`                                              |
| G4   | The position authority placed and canceled an order. Phoenix returned `IncorrectAuthority` on its withdrawal attempt                   | `G4.delegate.place`, `G4.delegate.cancel`, `G4.delegate.withdraw` |
| G5   | Phoenix returned `OracleMarkPriceUnavailable` with the older price snapshot. The refreshed order filled for 0.10 SOL                   | `G5.stale.order`, `G5.refreshed.order`                            |

The probe trader at `6qhA4ozzxQuoeXMCCqv1qy9XqUZXN5qizzzTxDkf3SDM` decoded its authority as `9pWjBNzs58Sna5q6a8pKANeZRZXw8Pe8PiDg9TUKBgiH`. Squads invoked Eternal directly and the vault PDA signed the invocation. The transaction logs show both program invocations.

Eternal is the Phoenix perpetuals program. Its production program ID is `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`. Squads v4 is `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`. The LiteSVM fixtures use the same executable program bytes from mainnet. [Rise constants](https://github.com/Ellipsis-Labs/rise-public/blob/eb1f1f85bcfc76ea8e23e617ab2de42f23168e3a/ts/src/core/constants.ts) · [Squads source](https://github.com/Squads-Protocol/v4)
