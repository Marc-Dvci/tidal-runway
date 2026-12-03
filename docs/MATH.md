# Runway and margin

The planner sizes the short in whole base lots from monthly payroll times the selected months divided by the SOL mark. The bid walk applies an executable price floor rounded up to the next tick. Each level contributes its volume once. The Phoenix IOC packet requires the entire quantity and carries the same price floor. [Phoenix orders](https://docs.phoenix.trade/sdk/orders)

The quoted initial position margin is short SOL times mark divided by the maximum leverage at that size. In the recorded market, the SOL leverage tier allowed 25 times leverage up to 321,646.84 SOL. The maintenance factor multiplies that result. Effective collateral adds the quote balance, discounted SOL at index, discounted positive PnL, all negative PnL and unsettled funding. The planner uses the native SOL collateral limit of 1,000 SOL per trader account, capped by the exchange-wide headroom, the spot weight, the SOL tier, and the active market parameters in the dated [snapshot](../data/phoenix-sol-2026-12-01.json). [Phoenix margin math](https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math) · [Leverage tiers](https://docs.phoenix.trade/phoenix/margin-and-risk/leverage-tiers)

For a short of size $S$, spot collateral $C$, price $P$ and entry $P_0$, the upside calculation fixes the index-to-mark ratio $I/P=k$. Solving the maintenance equality on the losing side gives:

```text
Q + w C k P - S(P - P0) = m S P / L
P = (S P0 + Q) / (S + m S / L - w C k)
```

$Q$ is the initial USDC buffer net of entry fees, $w$ the spot weight, $m$ the maintenance factor and $L$ the size tier's leverage. A nonpositive denominator produces no finite upside crossing under the fixed parameters. The displayed value is an entry sensitivity. Funding, subsequent trades and a change in the spot-index basis change account health.

Positive funding rates pay the short. The planner reads the last 364 days of hourly Phoenix funding and assigns each payment to its hour, so a payment cranked a few minutes late stays in sequence. It replays the chosen tenor from every day with complete hourly data. Each hour counts the slices still open, so a six-month window weights its first month by six sixths and its last by one sixth. With at least four whole windows, it reports the 5th to 95th percentile of net funding on the locked notional and sets the reserve estimate to the 5th-percentile cost. With fewer whole windows, it scales each complete seven-day block by the time-weighted exposure of the declining hedge over the tenor. The risk estimate holds the index-to-mark ratio fixed. It includes unsettled funding at checkpoints that record the market accumulator and position snapshot. Phoenix can sell spot collateral to cover realized quote debt once the debt ratio crosses the venue's threshold. [Funding](https://docs.phoenix.trade/phoenix/margin-and-risk/funding-rate) · [Risk tiers and liquidation](https://docs.phoenix.trade/phoenix/margin-and-risk/liquidations)

A payday sells the scheduled SOL and buys back that month's lots. The realized USDC credit is the token balance increase on the vault. The net delivery adds the change in Phoenix quote collateral. At flat spot and futures prices, with a 1:1 collateral ratio, the scheduled slices sum to the entry notional before fees and funding. The backtest closes, on each payday, the oldest lots that locked one month of payroll and opens new lots to keep six months locked within the 1,000 SOL collateral cap. It applies its stated spot and taker costs.

A payday gain release requests the smallest of the cash shortfall, the realized increase in Phoenix quote collateral, and the quote balance above the selected USDC buffer. It needs a Squads vote and must pass Phoenix withdrawal rules. The recorded cash column increases by the confirmed vault USDC delta. [Phoenix withdrawals](https://docs.phoenix.trade/phoenix/collateral-and-accounts/collateral)
