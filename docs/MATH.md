# Runway and margin

The planner sizes the short in whole base lots from monthly payroll times the selected months divided by the SOL mark. The bid walk applies an executable price floor rounded up to the next tick. Each level contributes its volume once. The Phoenix IOC packet requires the entire quantity and carries the same price floor. [Phoenix orders](https://docs.phoenix.trade/sdk/orders)

The quoted initial position margin is short SOL times mark divided by the maximum leverage at that size. The maintenance factor multiplies that result. Effective collateral adds the quote balance, discounted SOL at index, discounted positive PnL, all negative PnL and unsettled funding. The planner uses the credited collateral cap, the spot weight, the SOL tier, and the active market parameters in the dated [snapshot](../data/phoenix-sol-2026-12-01.json). [Phoenix margin math](https://docs.phoenix.trade/phoenix/margin-and-risk/margin-math) · [Leverage tiers](https://docs.phoenix.trade/phoenix/margin-and-risk/leverage-tiers)

For a short of size $S$, spot collateral $C$, price $P$ and entry $P_0$, the upside calculation fixes the index-to-mark ratio $I/P=k$. Solving the maintenance equality on the losing side gives:

```text
Q + w C k P - S(P - P0) = m S P / L
P = (S P0 + Q) / (S + m S / L - w C k)
```

$Q$ is the initial USDC buffer net of entry fees, $w$ the spot weight, $m$ the maintenance factor and $L$ the size tier's leverage. A nonpositive denominator produces no finite upside crossing under the fixed parameters. The displayed value is an entry sensitivity. Funding, subsequent trades and a change in the spot-index basis change account health.

Positive funding rates pay the short. The engine converts Phoenix's hourly percentage into a fraction, computes historical seven-day scenarios and scales each by the time-weighted exposure of the declining hedge. The 5th and 95th percentiles give a projected range. The lower tail, rounded up to cents, sets the reserve estimate. Phoenix can sell spot collateral to cover realized quote debt once the debt ratio crosses the venue's threshold. [Funding](https://docs.phoenix.trade/phoenix/margin-and-risk/funding-rate) · [Risk tiers and liquidation](https://docs.phoenix.trade/phoenix/margin-and-risk/liquidations)

A payday sells the scheduled SOL and buys back that month's lots. The realized USDC credit is the token balance increase on the vault. The net delivery adds the change in Phoenix quote collateral. At flat spot and futures prices, with a 1:1 collateral ratio, the scheduled slices sum to the entry notional before fees and funding. The backtest applies its stated spot and taker costs and reports the cap-constrained policy separately from the full-size hedge scenario.
