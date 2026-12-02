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

export async function inspectVault(address: string) {
  let multisig: PublicKey;
  try {
    multisig = new PublicKey(address.trim());
  } catch {
    throw new Error("Enter a Squads v4 multisig address.");
  }
  const [vaultKey] = getVaultPda({ multisigPda: multisig, index: 0 });
  const vault = vaultKey.toBase58() as Authority;
  const [traderAddress, tokenAddress] = await Promise.all([
    getPhoenixTraderSubaccountAddress({ authority: vault, traderPdaIndex: 0, subaccountIndex: 0 }),
    getPhoenixTraderTokenAccountAddress(vault, USDC_MINT_ADDRESS),
  ]);
  const rpc = new Connection("https://solana-rpc.publicnode.com", {
    commitment: "confirmed",
    disableRetryOnRateLimit: true,
    fetch: (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(8000) }),
  });
  const [squad, native, token, position] = await rpc.getMultipleAccountsInfo([
    multisig,
    vaultKey,
    new PublicKey(tokenAddress),
    new PublicKey(traderAddress),
  ]);
  if (
    !squad?.owner.equals(PROGRAM_ID) ||
    !accounts.multisigDiscriminator.every((byte, index) => byte === squad.data[index])
  ) {
    throw new Error("Enter a Squads v4 multisig address.");
  }
  const [config] = accounts.Multisig.deserialize(squad.data);
  const usdc = token?.owner.toBase58() === SPL_TOKEN_PROGRAM_ADDRESS ? decodeTokenAccount(token.data) : null;
  const trader = position?.owner.toBase58() === PHOENIX_PROGRAM_ADDRESS ? decodeTrader(position.data) : null;
  return {
    vault,
    threshold: config.threshold,
    members: config.members.map(({ key }) => key.toBase58()),
    sol: (native?.lamports ?? 0) / 1e9,
    usdc: usdc?.mint === USDC_MINT_ADDRESS && usdc.owner === vault ? Number(usdc.amount) / 1e6 : 0,
    trader: trader?.authority === vault ? traderAddress : null,
    creditedSol: trader?.authority === vault ? Number(trader.nativeSolCollateral) / 1e9 : 0,
  };
}
