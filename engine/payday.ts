import { Decimal } from "decimal.js";

/** All amounts are atomic USDC units. */
export function eligibleGainRelease({
  target,
  credited,
  gain,
  collateral,
  reserve,
}: {
  target: bigint;
  credited: bigint;
  gain: bigint;
  collateral: bigint;
  reserve: bigint;
}) {
  const amount = [target - credited, gain, collateral - reserve].reduce((a, b) => (a < b ? a : b));
  return amount > 0n ? amount : 0n;
}

/**
 * The signed USDC transfer, in atomic units, that settles a payday slice inside the payday proposal.
 * A positive amount withdraws the short's realized gain to the vault. A negative amount returns its realized
 * loss to Phoenix from the larger spot sale. The bound prices the buy-back at its limit and charges the taker
 * fee at that limit, so a withdrawal never exceeds the realized gain and a deposit always covers the realized loss.
 */
export function paydaySettlement({
  closeSol,
  entryPrice,
  closeLimit,
  takerFee,
}: {
  closeSol: number;
  entryPrice: number;
  closeLimit: number;
  takerFee: number;
}) {
  const fee = new Decimal(closeSol).times(closeLimit).times(takerFee);
  const value = new Decimal(closeSol).times(new Decimal(entryPrice).minus(closeLimit)).minus(fee);
  return BigInt(value.times(1e6).floor().toFixed(0));
}
