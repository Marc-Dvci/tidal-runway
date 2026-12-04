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
 * The posted SOL, in lamports, that Phoenix returns to the vault when a payday buys back `closeLots` of the
 * `openLots` still short. Phoenix keeps what the rest of the short needs: one posted SOL per shorted SOL, or the
 * posted share when the lock posted more SOL than it shorted. A lock that posted part of the hedged SOL therefore
 * pays its first paydays from the SOL the vault kept and releases posted SOL only once it backs the whole open
 * short. It reads the posted balance at proposal time, so a top-up changes the later releases.
 */
export function paydayRelease({
  postedLamports,
  closeLots,
  openLots,
  lamportsPerLot,
}: {
  postedLamports: bigint;
  closeLots: number;
  openLots: number;
  lamportsPerLot: bigint;
}) {
  const remaining = openLots - closeLots;
  if (remaining <= 0) return postedLamports;
  const matched = BigInt(remaining) * lamportsPerLot;
  const proportional = (postedLamports * BigInt(remaining)) / BigInt(openLots);
  const needed = matched > proportional ? matched : proportional;
  return needed < postedLamports ? postedLamports - needed : 0n;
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
