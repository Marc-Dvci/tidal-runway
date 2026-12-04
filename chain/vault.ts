import { Connection, PublicKey } from "@solana/web3.js";
import { accounts, getVaultPda, PROGRAM_ID } from "@sqds/multisig";
import type { Authority } from "@ellipsis-labs/rise";
import {
  decodeTokenAccount,
  decodeTrader,
  getPhoenixTraderSubaccountAddress,
  getPhoenixTraderTokenAccountAddress,
  PHOENIX_PROGRAM_ADDRESS,
  SPL_TOKEN_PROGRAM_ADDRESS,
  USDC_MINT_ADDRESS,
} from "@ellipsis-labs/rise";

export const invalidAddress = "Enter a Squads v4 multisig or vault address.";
export const unknownVault =
  "Squads shows the multisig address under Settings. Paste it here to read this vault.";

const rpc = new Connection("https://solana-rpc.publicnode.com", {
  commitment: "confirmed",
  disableRetryOnRateLimit: true,
  fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(8000) }),
});

const vaultOf = (multisig: PublicKey) => getVaultPda({ multisigPda: multisig, index: 0 })[0];

/**
 * Reads the default vault of a Squads v4 multisig from mainnet. The address is the multisig, or a default vault
 * listed in `known`, which maps the census vaults to their multisigs.
 */
export async function inspectVault(address: string, known: Record<string, string> = {}) {
  let entered: PublicKey;
  try {
    entered = new PublicKey(address.trim());
  } catch {
    throw new Error(invalidAddress);
  }
  const read = async (multisig: PublicKey) => {
    const vaultKey = vaultOf(multisig);
    const vault = vaultKey.toBase58() as Authority;
    const [traderAddress, tokenAddress] = await Promise.all([
      getPhoenixTraderSubaccountAddress({ authority: vault, traderPdaIndex: 0, subaccountIndex: 0 }),
      getPhoenixTraderTokenAccountAddress(vault, USDC_MINT_ADDRESS),
    ]);
    const [squad, native, token, position] = await rpc.getMultipleAccountsInfo([
      multisig,
      vaultKey,
      new PublicKey(tokenAddress),
      new PublicKey(traderAddress),
    ]);
    const isMultisig =
      squad?.owner.equals(PROGRAM_ID) &&
      accounts.multisigDiscriminator.every((byte, index) => byte === squad.data[index]);
    return { multisig, vault, traderAddress, squad: isMultisig ? squad : null, native, token, position };
  };
  const listed = known[entered.toBase58()];
  const { multisig, vault, traderAddress, squad, native, token, position } = await read(
    listed ? new PublicKey(listed) : entered,
  );
  if (!squad) throw new Error(unknownVault);
  const [config] = accounts.Multisig.deserialize(squad.data);
  const usdc = token?.owner.toBase58() === SPL_TOKEN_PROGRAM_ADDRESS ? decodeTokenAccount(token.data) : null;
  const trader = position?.owner.toBase58() === PHOENIX_PROGRAM_ADDRESS ? decodeTrader(position.data) : null;
  return {
    multisig: multisig.toBase58(),
    vault,
    threshold: config.threshold,
    members: config.members.map(({ key }) => key.toBase58()),
    sol: (native?.lamports ?? 0) / 1e9,
    usdc: usdc?.mint === USDC_MINT_ADDRESS && usdc.owner === vault ? Number(usdc.amount) / 1e6 : 0,
    trader: trader?.authority === vault ? traderAddress : null,
    creditedSol: trader?.authority === vault ? Number(trader.nativeSolCollateral) / 1e9 : 0,
  };
}
