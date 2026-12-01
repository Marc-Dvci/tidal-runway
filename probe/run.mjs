import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import * as phoenix from "@ellipsis-labs/rise";
import { Keypair } from "@solana/web3.js";
import * as squads from "@sqds/multisig";
import {
  account,
  asWeb3,
  connection,
  createLocalChain,
  forkUrl,
  fund,
  local,
  mainnetUrl,
  readData,
  rpc,
  stringify,
  toAddress,
} from "../chain/fork.mjs";

const phoenixApi = "https://perp-api.phoenix.trade";
const symbol = "SOL";
const evidence = { startedAt: new Date().toISOString(), forkUrl, transactions: [], states: {} };
const { send, traderState, grantLocalOnboarding, createMultisig, vote } = createLocalChain(evidence);

async function run(client) {
  // Only an actual local Surfnet supports these read methods.
  await local("surfnet_getStreamedAccounts");
  const [eternal, squadsProgram] = await Promise.all([
    account(phoenix.PHOENIX_PROGRAM_ADDRESS),
    account(toAddress(squads.PROGRAM_ID)),
  ]);
  assert(eternal?.executable && squadsProgram?.executable);
  evidence.states.programs = [phoenix.PHOENIX_PROGRAM_ADDRESS, toAddress(squads.PROGRAM_ID)];
  const { exchange, markets } = await client.exchange.ready();
  assert.equal(exchange.programId, phoenix.PHOENIX_PROGRAM_ADDRESS);
  const market = markets.find((row) => row.symbol === symbol);
  assert(market, "SOL market is absent");
  evidence.states.market = market;
  const prices = await client.api.markets().getLatestMarketStats(symbol);
  evidence.states.mark = prices;
  console.log("SOL mark", stringify(prices));
  const mark = prices.mark_price ?? prices.markPrice;
  assert(Number.isFinite(mark) && mark > 0, "SOL mark is absent");
  const priceAccounts = [exchange.perpAssetMap, market.marketPubkey, market.splinePubkey];
  const storedSnapshot = process.argv[2];
  const earlierPrices = storedSnapshot
    ? JSON.parse((await readFile(storedSnapshot, "utf8")).replace(/^\uFEFF/, ""))
    : await rpc(mainnetUrl, "getMultipleAccounts", [
        priceAccounts,
        { encoding: "base64", commitment: "confirmed" },
      ]);
  const [onboarder, wallet, ...members] = Array.from({ length: 7 }, () => Keypair.generate());
  for (const key of [onboarder, wallet, ...members]) await fund(key.publicKey, 20_000_000_000);
  const addresses = {
    phoenixProgramAddress: exchange.programId,
    logAuthorityAddress: phoenix.PHOENIX_LOG_AUTHORITY_ADDRESS,
    globalConfigurationAddress: exchange.globalConfig,
  };
  const depositClient = { exchange: client.exchange, addresses };
  const getTrader = (authority) =>
    client.pda.getTraderAddress({
      authority,
      traderPdaIndex: 0,
      subaccountIndex: 0,
    });
  const register = (authority, payer) =>
    client.ixs.buildRegisterTrader({
      authority,
      feePayer: payer,
      marginType: phoenix.MarginType.Cross,
    });
  const deposit = async (authority, lamports) =>
    (await phoenix.buildNativeSolDepositFlow({ authority, lamports }, depositClient)).instructions.map(
      asWeb3,
    );
  const limit = async (authority, price, positionAuthority) =>
    asWeb3(
      await client.ixs.buildPlaceLimitOrder({
        authority,
        positionAuthority,
        symbol,
        orderPacket: await client.orderPackets.buildLimitOrderPacket({
          symbol,
          side: phoenix.Side.Ask,
          priceUsd: price,
          baseUnits: "0.1",
        }),
      }),
    );
  const cancel = async (authority, positionAuthority) =>
    asWeb3(await client.ixs.buildCancelAll({ authority, positionAuthority, symbol }));
  const ioc = async (authority, side, baseUnits, priceLimitUsd, orderFlags) =>
    asWeb3(
      await client.ixs.buildPlaceMarketOrder({
        authority,
        symbol,
        orderPacket: await client.orderPackets.buildMarketOrderPacket({
          symbol,
          side,
          baseUnits,
          priceLimitUsd,
          orderFlags,
        }),
      }),
    );
  const withdraw = (authority, traderAccount, lamports, signer = authority) =>
    asWeb3(
      phoenix.buildWithdrawNativeSolIx({
        programAddress: exchange.programId,
        globalConfigurationAddress: exchange.globalConfig,
        trader: signer,
        traderAccount,
        destination: authority,
        perpAssetMap: exchange.perpAssetMap,
        withdrawQueue: exchange.withdrawQueue,
        globalTraderIndex: exchange.globalTraderIndex,
        activeTraderBuffer: exchange.activeTraderBuffer,
        action: { kind: "withoutExcess", lamports },
      }),
    );
  const refresh = async (resetBook = false) => {
    const keys = resetBook ? priceAccounts : [exchange.perpAssetMap];
    for (const key of keys) await local("surfnet_resetAccount", [key, { includeOwnedAccounts: false }]);
    const slot = await rpc(mainnetUrl, "getSlot", [{ commitment: "confirmed" }]);
    if (slot > (await connection.getSlot())) {
      await local("surfnet_timeTravel", [{ absoluteSlot: slot }]);
    }
  };
  const solPosition = (state) =>
    state.positions.entries.find(({ key }) => key === BigInt(market.assetId))?.value.baseLotPosition ?? 0n;
  const walletAuthority = toAddress(wallet.publicKey);
  const walletTrader = await getTrader(walletAuthority);
  await send("G1.wallet.register", wallet, [asWeb3(await register(walletAuthority, walletAuthority))]);
  await traderState("walletRegistered", walletTrader);
  const initialDeposit = await send(
    "G1.wallet.deposit",
    wallet,
    await deposit(walletAuthority, 3_000_000_000n),
    [],
    [],
    true,
  );
  await refresh(true);
  const restingAsk = (mark * 1.015).toFixed(4);
  const cold = await send(
    "G1.wallet.order-before-activation",
    wallet,
    [await limit(walletAuthority, restingAsk)],
    [],
    [],
    true,
  );
  if (cold.error || initialDeposit.error) {
    assert(
      cold.logs.some((line) => /TraderCapabilityDenied|state Frozen/.test(line)),
      "Onboarding fallback requires evidence that Phoenix rejected the inactive trader",
    );
  }

  let permission;
  if (cold.error) {
    permission = await grantLocalOnboarding(exchange, onboarder.publicKey);
  }
  const activate = async (label, traderAuthority) => {
    permission ??= await grantLocalOnboarding(exchange, onboarder.publicKey);
    const ix = await client.ixs.buildOnboardTraderDelegated({
      authority: toAddress(onboarder.publicKey),
      traderAuthority,
      permissionAccount: permission,
    });
    await send(label, onboarder, [asWeb3(ix)]);
  };
  if (cold.error) {
    await activate("G1.wallet.activate", walletAuthority);
    const state = await traderState("walletActivated", walletTrader);
    if (state.nativeSolLamports === 0n) {
      await send("G1.wallet.deposit-active", wallet, await deposit(walletAuthority, 3_000_000_000n));
    }
    await refresh(true);
    await send("G1.wallet.place", wallet, [await limit(walletAuthority, restingAsk)]);
  }
  await send("G1.wallet.cancel", wallet, [await cancel(walletAuthority)]);
  await traderState("walletPlaceAndCancel", walletTrader);

  const multisig = await createMultisig(members);
  const vault = toAddress(multisig.vaultPda);
  const vaultTrader = await getTrader(vault);
  // The vault PDA pays registration rent through Squads. No Phoenix signer is
  // present in the registration instruction.
  await vote("G2.vault.register", multisig, [asWeb3(await register(vault, vault))]);
  assert.equal((await traderState("vaultRegistered", vaultTrader)).authority, vault);
  if (cold.error) {
    await activate("G2.vault.activate", vault);
    assert.equal((await traderState("vaultActivated", vaultTrader)).authority, vault);
  }
  await vote("G3.vault.deposit", multisig, await deposit(vault, 5_000_000_000n));
  assert.equal((await traderState("vaultDeposit", vaultTrader)).nativeSolLamports, 5_000_000_000n);

  await refresh(true);
  await vote("G3.vault.short", multisig, [
    await ioc(vault, phoenix.Side.Ask, "0.2", (mark * 0.99).toFixed(4)),
  ]);
  const opened = await traderState("vaultShort", vaultTrader);
  assert.equal(solPosition(opened), -20n, "Short did not fill for 0.20 SOL");
  await vote("G3.vault.close-part", multisig, [
    await ioc(vault, phoenix.Side.Bid, "0.1", (mark * 1.01).toFixed(4), phoenix.OrderFlags.ReduceOnly),
  ]);
  assert.equal(
    solPosition(await traderState("vaultPartialClose", vaultTrader)),
    -10n,
    "Reduce-only order did not buy back 0.10 SOL",
  );
  const balanceBeforeWithdraw = await connection.getBalance(multisig.vaultPda);
  await vote("G3.vault.withdraw", multisig, [withdraw(vault, vaultTrader, 500_000_000n)]);
  const withdrawn = await traderState("vaultWithdraw", vaultTrader);
  assert.equal(withdrawn.nativeSolLamports, 4_500_000_000n);
  const balanceAfterWithdraw = await connection.getBalance(multisig.vaultPda);
  assert.equal(balanceAfterWithdraw - balanceBeforeWithdraw, 500_000_000);
  evidence.states.vaultBalanceLamports = { balanceBeforeWithdraw, balanceAfterWithdraw };

  const delegate = members[4];
  const positionAuthority = toAddress(delegate.publicKey);
  await vote("G4.vault.delegate", multisig, [
    asWeb3(
      await client.ixs.buildDelegateTrader({
        traderWallet: vault,
        traderPdaIndex: 0,
        traderSubaccountIndex: 0,
        newPositionAuthority: positionAuthority,
      }),
    ),
  ]);
  assert.equal((await traderState("vaultDelegated", vaultTrader)).positionAuthority, positionAuthority);
  await send("G4.delegate.place", delegate, [await limit(vault, restingAsk, positionAuthority)]);
  await send("G4.delegate.cancel", delegate, [await cancel(vault, positionAuthority)]);
  const forbidden = await send(
    "G4.delegate.withdraw",
    delegate,
    [withdraw(vault, vaultTrader, 500_000_000n, positionAuthority)],
    [],
    [],
    true,
  );
  assert(
    forbidden.error && forbidden.logs.some((line) => /auth|signer/i.test(line)),
    "Expected Phoenix to refuse the delegated withdrawal on authority grounds",
  );

  // Let an authentic snapshot age against the chain clock. The fork can then
  // fetch current accounts at the same clock, without rewinding the validator.
  const targetSlot = earlierPrices.context.slot + 1_850;
  console.log("G5 waiting for mainnet slot", targetSlot);
  while ((await rpc(mainnetUrl, "getSlot", [{ commitment: "confirmed" }])) < targetSlot) {
    await delay(12_000);
  }
  await refresh();
  for (const [index, raw] of earlierPrices.value.entries()) {
    assert(raw?.owner === exchange.programId && !raw.executable, "Expected Phoenix price account");
    await local("surfnet_setAccount", [
      priceAccounts[index],
      {
        owner: raw.owner,
        lamports: raw.lamports,
        data: readData(raw).toString("hex"),
        executable: false,
      },
    ]);
  }
  evidence.states.staleSnapshotSlot = earlierPrices.context.slot;
  const stale = await send(
    "G5.stale.order",
    wallet,
    [await ioc(walletAuthority, phoenix.Side.Ask, "0.1", (mark * 0.99).toFixed(4))],
    [],
    [],
    true,
  );
  assert(
    stale.error && stale.logs.some((line) => /stale|mark price|oracle/i.test(line)),
    "Expected an oracle or mark freshness error",
  );
  await refresh(true);
  await send("G5.refreshed.order", wallet, [
    await ioc(walletAuthority, phoenix.Side.Ask, "0.1", (mark * 0.99).toFixed(4)),
  ]);
  assert.equal(solPosition(await traderState("walletRefreshedFill", walletTrader)), -10n);
}

const client = phoenix.createPhoenixClient({
  apiUrl: phoenixApi,
  rpcUrl: forkUrl,
  exchangeMetadata: { stream: false },
});
try {
  await run(client);
} catch (error) {
  evidence.failure = error.stack ?? String(error);
  console.error(error);
  process.exitCode = 1;
} finally {
  client.dispose();
  await mkdir(".ballast", { recursive: true });
  const file = `.ballast/probe-${evidence.startedAt.replaceAll(":", "-")}.json`;
  await writeFile(file, `${stringify(evidence)}\n`);
  console.log("Evidence", file);
}
