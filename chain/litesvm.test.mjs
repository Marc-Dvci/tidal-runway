import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  ComputeBudgetProgram,
  Keypair,
  SystemProgram,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { getTransactionDecoder } from "@solana/kit";
import { Clock, FailedTransactionMetadata, LiteSVM } from "litesvm";
import * as p from "@ellipsis-labs/rise";
import * as s from "@sqds/multisig";
import { asWeb3, toAddress, toKey } from "./fork.mjs";

const root = resolve(process.env.TIDAL_SVM_FIXTURE ?? ".tidal/litesvm");

test("mainnet programs enforce the vault approvals, keeper role, price floor and delegated withdrawal on SOL collateral", async () => {
  const { rows, exchange, market, versions, clock, restart } = JSON.parse(
    await readFile(resolve(root, "fixture.json"), "utf8"),
  );
  const svm = new LiteSVM().withSigverify(true).withBlockhashCheck(true);
  for (const { programId, sha256 } of versions) {
    const bytes = await readFile(resolve(root, `${programId}.so`));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256);
    svm.addProgram(programId, bytes);
  }
  const clockData = Buffer.from(rows[clock].data[0], "base64");
  const epochStart = clockData.readBigInt64LE(8);
  const epoch = clockData.readBigUInt64LE(16);
  const leaderEpoch = clockData.readBigUInt64LE(24);
  const unixTime = clockData.readBigInt64LE(32);
  const slot = clockData.readBigUInt64LE(0);
  const setClock = (n) => svm.setClock(new Clock(n, epochStart, epoch, leaderEpoch, unixTime));
  setClock(slot);
  svm.setLastRestartSlot(p.decodeLastRestartSlot(Buffer.from(rows[restart].data[0], "base64")));
  for (const [address, row] of Object.entries(rows)) {
    if (address === clock || address === restart || row === null) continue;
    svm.setAccount({
      address,
      programAddress: row.owner,
      data: Buffer.from(row.data[0], "base64"),
      executable: row.executable,
      lamports: BigInt(row.lamports),
      space: BigInt(row.space),
    });
  }
  const decoder = getTransactionDecoder();
  const submit = (payer, instructions, intendedError) => {
    svm.expireBlockhash();
    const message = new TransactionMessage({
      payerKey: payer.publicKey,
      recentBlockhash: svm.latestBlockhash(),
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...instructions],
    }).compileToV0Message();
    const tx = new VersionedTransaction(message);
    tx.sign([payer]);
    const result = svm.sendTransaction(decoder.decode(tx.serialize()));
    if (intendedError) {
      assert(result instanceof FailedTransactionMetadata);
      assert.match(result.meta().logs().join("\n"), intendedError);
    } else if (result instanceof FailedTransactionMetadata) {
      assert.fail(`${JSON.stringify(result.err())}\n${result.meta().logs().join("\n")}`);
    }
  };
  // The keeper can propose and execute, but Squads refuses its vote.
  const [creator, voter, outsider, keeper] = Array.from({ length: 4 }, () => Keypair.generate());
  for (const kp of [creator, voter, outsider, keeper]) svm.airdrop(toAddress(kp.publicKey), 25_000_000_000n);
  const [multisigPda] = s.getMultisigPda({ createKey: creator.publicKey });
  const [vaultPda] = s.getVaultPda({ multisigPda, index: 0 });
  const vault = toAddress(vaultPda);
  svm.airdrop(vault, 20_000_000_000n);
  const [config] = s.getProgramConfigPda({});
  const configBytes = svm.getAccount(toAddress(config)).data;
  const treasury = s.accounts.ProgramConfig.deserialize(Buffer.from(configBytes))[0].treasury;
  submit(creator, [
    s.instructions.multisigCreateV2({
      treasury,
      creator: creator.publicKey,
      multisigPda,
      createKey: creator.publicKey,
      configAuthority: null,
      threshold: 2,
      timeLock: 0,
      rentCollector: null,
      members: [
        ...[creator, voter].map(({ publicKey }) => ({
          key: publicKey,
          permissions: s.types.Permissions.all(),
        })),
        {
          key: keeper.publicKey,
          permissions: s.types.Permissions.fromPermissions([
            s.types.Permission.Initiate,
            s.types.Permission.Execute,
          ]),
        },
      ],
    }),
  ]);
  const connection = {
    async getAccountInfo(key) {
      const state = svm.getAccount(toAddress(key));
      return state.exists ? { data: Buffer.from(state.data) } : null;
    },
  };
  let txIndex = 0n;
  const vote = async (input, control) => {
    txIndex += 1n;
    const transactionIndex = txIndex;
    const transactionMessage = new TransactionMessage({
      payerKey: vaultPda,
      recentBlockhash: svm.latestBlockhash(),
      instructions: input,
    });
    const args = { multisigPda, transactionIndex, creator: creator.publicKey };
    submit(creator, [
      s.instructions.vaultTransactionCreate({
        ...args,
        vaultIndex: 0,
        ephemeralSigners: 0,
        transactionMessage,
      }),
      s.instructions.proposalCreate(args),
    ]);
    if (control === "member") {
      submit(
        keeper,
        [s.instructions.proposalApprove({ multisigPda, transactionIndex, member: keeper.publicKey })],
        /Unauthorized/,
      );
    }
    for (const member of [creator, voter]) {
      submit(member, [
        s.instructions.proposalApprove({ multisigPda, transactionIndex, member: member.publicKey }),
      ]);
    }
    if (control === "member") {
      const invalid = await s.instructions.vaultTransactionExecute({
        connection,
        multisigPda,
        transactionIndex,
        member: outsider.publicKey,
      });
      submit(outsider, [invalid.instruction], /NotAMember|MemberDoesNotExist|not a member/i);
    }
    const executable = await s.instructions.vaultTransactionExecute({
      connection,
      multisigPda,
      transactionIndex,
      member: keeper.publicKey,
    });
    submit(keeper, [executable.instruction], control instanceof RegExp ? control : undefined);
  };
  const traderAccount = await p.getPhoenixTraderSubaccountAddress({
    authority: vault,
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const updates = {
    globalTraderIndex: exchange.globalTraderIndex,
    activeTraderBuffer: exchange.activeTraderBuffer,
    perpAssetMap: exchange.perpAssetMap,
    withdrawQueue: exchange.withdrawQueue,
  };
  const register = asWeb3(
    p.buildRegisterTraderIx({
      payer: vault,
      trader: vault,
      traderAccount,
      maxPositions: 32n,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    }),
  );
  const risk = exchange.currentAuthorities.riskAuthority;
  const permissionAccount = await p.getPhoenixPermissionAddress(risk, vault, exchange.programId);
  const permission = Buffer.alloc(168);
  createHash("sha256").update("account:permission_account").digest().copy(permission, 0, 0, 8);
  toKey(risk).toBuffer().copy(permission, 8);
  vaultPda.toBuffer().copy(permission, 40);
  permission.writeBigUInt64LE(p.TRADER_ONBOARDING_PERMISSION, 80);
  permission.writeBigInt64LE(-1n, 96);
  svm.setAccount({
    address: permissionAccount,
    programAddress: exchange.programId,
    data: permission,
    executable: false,
    lamports: svm.minimumBalanceForRentExemption(168n),
    space: 168n,
  });
  const onboard = asWeb3(
    p.buildOnboardTraderDelegatedIx({ ...updates, authority: vault, traderAccount, permissionAccount }),
  );
  await vote([register, onboard], "member");
  const state = () => p.decodeTrader(svm.getAccount(traderAccount).data);
  const exposure = () =>
    state().positions.entries.find(({ key }) => key === BigInt(market.assetId))?.value.baseLotPosition ?? 0n;
  assert.equal(state().authority, vault);
  assert.equal(state().positionAuthority, vault);
  const traderTokenAccount = await p.getPhoenixTraderTokenAccountAddress(vault, exchange.canonicalMint);
  const tokenData = Buffer.alloc(165);
  toKey(exchange.canonicalMint).toBuffer().copy(tokenData, 0);
  vaultPda.toBuffer().copy(tokenData, 32);
  tokenData.writeBigUInt64LE(100_000_000n, 64);
  tokenData[108] = 1;
  svm.setAccount({
    address: traderTokenAccount,
    programAddress: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    data: tokenData,
    executable: false,
    lamports: svm.minimumBalanceForRentExemption(165n),
    space: 165n,
  });
  const quoteAccounts = {
    ...updates,
    trader: vault,
    traderAccount,
    mint: exchange.canonicalMint,
    globalVault: exchange.globalVault,
  };
  await vote([asWeb3(p.buildDepositFundsIx({ ...quoteAccounts, traderTokenAccount, amount: 100_000_000n }))]);
  await vote([
    asWeb3(p.buildReallocTraderIx({ payer: vault, trader: vault, traderAccount })),
    SystemProgram.transfer({
      fromPubkey: vaultPda,
      toPubkey: toKey(traderAccount),
      lamports: 5_000_000_000n,
    }),
    asWeb3(p.buildSyncNativeIx({ ...updates, traderAccount })),
  ]);
  assert.equal(state().nativeSolCollateral, 5_000_000_000n);
  const asset = p
    .decodePerpAssetMap(svm.getAccount(exchange.perpAssetMap).data)
    .metadata.entries.find(({ key }) => key === "SOL");
  const mark =
    Number(asset.value.oraclePrice.markPrice.price.ticks) *
    market.tickSize *
    10 ** (market.baseLotsDecimals - 6);
  const order = (side, baseUnits, limit, orderFlags) =>
    asWeb3(
      p.buildPlaceMarketOrderIxResolved({
        exchange: {
          ...updates,
          phoenixProgramAddress: exchange.programId,
          logAuthorityAddress: p.PHOENIX_LOG_AUTHORITY_ADDRESS,
          globalConfigurationAddress: exchange.globalConfig,
        },
        market: { marketAddress: market.marketPubkey, splineCollection: market.splinePubkey },
        trader: { authority: vault, traderAccount },
        orderPacket: p.buildMarketOrderPacketFromMarketParams(
          {
            side,
            baseUnits,
            priceLimitUsd: limit.toFixed(5),
            orderFlags,
          },
          market,
        ),
      }),
    );
  await vote([order(p.Side.Ask, "0.20", mark * 1.15)], /IocMinimumNotMet|filled 0|IocOrder/i);
  assert.equal(exposure(), 0n);
  await vote([order(p.Side.Ask, "0.20", mark * 0.97)]);
  assert.equal(exposure(), -20n);
  await vote([order(p.Side.Bid, "0.10", mark * 1.03, p.OrderFlags.ReduceOnly)]);
  assert.equal(exposure(), -10n);
  const quoteBefore = state().state.quoteLotCollateral;
  const tokenBefore = p.decodeTokenAccount(svm.getAccount(traderTokenAccount).data).amount;
  await vote([
    asWeb3(
      p.buildWithdrawFundsIx({
        ...quoteAccounts,
        destinationTokenAccount: traderTokenAccount,
        amount: 5_000_000n,
      }),
    ),
  ]);
  assert.equal(exposure(), -10n);
  assert(state().state.quoteLotCollateral < quoteBefore);
  assert(p.decodeTokenAccount(svm.getAccount(traderTokenAccount).data).amount > tokenBefore);
  const withdraw = (trader) =>
    asWeb3(
      p.buildWithdrawNativeSolIx({
        ...updates,
        trader,
        traderAccount,
        destination: vault,
        action: { kind: "withoutExcess", lamports: 500_000_000n },
      }),
    );
  await vote([withdraw(vault)]);
  assert.equal(state().nativeSolCollateral, 4_500_000_000n);
  const delegate = toAddress(voter.publicKey);
  await vote([
    asWeb3(
      p.buildDelegateTraderIx({
        traderWallet: vault,
        traderAccount,
        newPositionAuthority: delegate,
      }),
    ),
  ]);
  assert.equal(state().positionAuthority, delegate);
  submit(voter, [withdraw(delegate)], /Incorrect authority/i);
  setClock(slot + 15_000n);
  await vote([order(p.Side.Ask, "0.10", mark * 0.97)], /OracleMarkPriceUnavailable|stale/);
  setClock(slot);
  await vote([order(p.Side.Bid, "0.10", mark * 1.03, p.OrderFlags.ReduceOnly)]);
  assert.equal(exposure(), 0n);
  await vote([
    asWeb3(
      p.buildWithdrawNativeSolIx({
        ...updates,
        trader: vault,
        traderAccount,
        destination: vault,
        action: { kind: "withoutExcess", lamports: state().nativeSolCollateral },
      }),
    ),
    asWeb3(
      p.buildWithdrawFundsIx({
        ...quoteAccounts,
        destinationTokenAccount: traderTokenAccount,
        amount: state().state.quoteLotCollateral,
      }),
    ),
  ]);
  assert.equal(state().nativeSolCollateral, 0n);
  assert.equal(state().state.quoteLotCollateral, 0n);
});
