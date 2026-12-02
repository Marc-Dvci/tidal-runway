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
