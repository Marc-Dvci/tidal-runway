import assert from "node:assert/strict";
import * as rise from "@ellipsis-labs/rise";
import { account, asWeb3, connection, forkUrl, local, mainnetUrl, readData, rpc } from "./fork.mjs";
import { phoenixApi, SOL } from "./market.ts";

export async function connectPhoenix() {
  const client = rise.createPhoenixClient({
    apiUrl: phoenixApi,
    rpcUrl: forkUrl,
    exchangeMetadata: { stream: false },
  });
  try {
    const { exchange, markets } = await client.exchange.ready();
    assert.equal(exchange.programId, rise.PHOENIX_PROGRAM_ADDRESS);
    const market = markets.find(({ symbol }) => symbol === SOL);
    assert(market, "Phoenix SOL market is absent");
    const addresses = {
      phoenixProgramAddress: exchange.programId,
      logAuthorityAddress: rise.PHOENIX_LOG_AUTHORITY_ADDRESS,
      globalConfigurationAddress: exchange.globalConfig,
    };
    const quote = {
      globalTraderIndex: exchange.globalTraderIndex,
      activeTraderBuffer: exchange.activeTraderBuffer,
      perpAssetMap: exchange.perpAssetMap,
      withdrawQueue: exchange.withdrawQueue,
    };
    return {
      exchange,
      dispose: () => client.dispose(),
      trader: (authority) =>
        client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex: 0 }),
      async registration(authority, permissionAccount) {
        return [
          asWeb3(
            await client.ixs.buildRegisterTrader({
              authority,
              feePayer: authority,
              marginType: rise.MarginType.Cross,
            }),
          ),
          asWeb3(
            await client.ixs.buildOnboardTraderDelegated({
              authority,
              traderAuthority: authority,
              permissionAccount,
            }),
          ),
        ];
      },
      async depositNative(authority, lamports) {
        const flow = await rise.buildNativeSolDepositFlow(
          { authority, lamports },
          { exchange: client.exchange, addresses },
        );
        return flow.instructions.map(asWeb3);
      },
      async depositQuote(authority, amount) {
        return (await client.ixs.buildDepositIxs({ authority, amount })).instructions.map(asWeb3);
      },
      async withdrawQuote(authority, amount) {
        return (await client.ixs.buildWithdrawIxs({ authority, amount })).instructions.map(asWeb3);
      },
      async delegate(authority, traderAccount, newPositionAuthority) {
        return [
          asWeb3(
            rise.buildUpdateTraderPreferenceBitsIx({
              traderWallet: authority,
              traderAccount,
              toggles: [{ target: rise.TraderPreferenceToggleTarget.PositionAuthoritySwap, set: false }],
            }),
          ),
          asWeb3(
            await client.ixs.buildDelegateTrader({
              traderWallet: authority,
              traderPdaIndex: 0,
              traderSubaccountIndex: 0,
              newPositionAuthority,
            }),
          ),
        ];
      },
      withdrawNative(authority, traderAccount, lamports) {
        return asWeb3(
          rise.buildWithdrawNativeSolIx({
            ...quote,
            programAddress: exchange.programId,
            globalConfigurationAddress: exchange.globalConfig,
            trader: authority,
            traderAccount,
            destination: authority,
            action: { kind: "withoutExcess", lamports },
          }),
        );
      },
      async order(authority, side, baseLots, priceLimitUsd) {
        assert(Number.isSafeInteger(baseLots) && baseLots > 0);
        const scale = 10 ** market.baseLotsDecimals;
        const orderPacket = await client.orderPackets.buildMarketOrderPacket({
          symbol: SOL,
          side,
          baseUnits: (baseLots / scale).toFixed(market.baseLotsDecimals),
          priceLimitUsd,
          orderFlags: side === rise.Side.Bid ? rise.OrderFlags.ReduceOnly : rise.OrderFlags.None,
        });
        assert.equal(orderPacket.numBaseLots, BigInt(baseLots));
        assert.equal(orderPacket.minBaseLotsToFill, BigInt(baseLots));
        return asWeb3(await client.ixs.buildPlaceMarketOrder({ authority, symbol: SOL, orderPacket }));
      },
      solPosition(state) {
        return state.positions.entries.find(({ key }) => key === BigInt(market.assetId))?.value;
      },
      async unsettledFunding(position) {
        if (!position?.baseLotPosition) return 0n;
        const raw = await account(exchange.perpAssetMap);
        assert.equal(raw?.owner, exchange.programId);
        const asset = rise.decodePerpAssetMap(readData(raw)).metadata.entries.find(({ key }) => key === SOL);
        assert(asset, "SOL funding accumulator is unavailable");
        return (
          -(asset.value.fundingAccumulator.cumulativeFundingRate - position.cumulativeFundingSnapshot) *
          position.baseLotPosition
        );
      },
      async refresh({ newBook = false, date } = {}) {
        const accounts = newBook
          ? [exchange.perpAssetMap, market.marketPubkey, market.splinePubkey]
          : [exchange.perpAssetMap];
        for (const address of accounts)
          await local("surfnet_resetAccount", [address, { includeOwnedAccounts: false }]);
        const mainnetSlot = await rpc(mainnetUrl, "getSlot", [{ commitment: "confirmed" }]);
        const localSlot = await connection.getSlot();
        if (date) {
          await local("surfnet_timeTravel", [
            {
              absoluteSlotAt: { slot: Math.max(mainnetSlot, localSlot) + 3, timestamp: Date.parse(date) },
            },
          ]);
        } else if (mainnetSlot > localSlot) {
          await local("surfnet_timeTravel", [{ absoluteSlot: mainnetSlot }]);
        }
        return mainnetSlot;
      },
    };
  } catch (error) {
    client.dispose();
    throw error;
  }
}
