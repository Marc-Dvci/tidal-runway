import { getBase58Decoder } from "@solana/kit";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as phoenix from "@ellipsis-labs/rise";
import {
  AddressLookupTableProgram,
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import * as squads from "@sqds/multisig";

// TIDAL_FORK_URL points a second local fork at its own port, so a browser session never shares a recorded run's clock.
export const forkUrl = process.env.TIDAL_FORK_URL ?? "http://127.0.0.1:18899";
export const mainnetUrl = "https://api.mainnet-beta.solana.com";
export const connection = new Connection(forkUrl, "confirmed");
export const stringify = (value) =>
  JSON.stringify(value, (_, field) => (typeof field === "bigint" ? field.toString() : field), 2);

export async function rpc(url, method, params = []) {
  assert(url === forkUrl || (url === mainnetUrl && ["getSlot", "getMultipleAccounts"].includes(method)));
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`${method}: HTTP ${response.status}`);
  const data = await response.json();
  if (data.error) throw new Error(`${method}: ${JSON.stringify(data.error)}`);
  return data.result;
}

export const local = (method, params) => rpc(forkUrl, method, params);
export const toAddress = (key) => key.toBase58();
export const toKey = (address) => new PublicKey(address);
export const asWeb3 = (ix) =>
  new TransactionInstruction({
    programId: toKey(ix.programAddress),
    keys: ix.accounts.map(({ address, role }) => ({
      pubkey: toKey(address),
      isSigner: (role & 2) !== 0,
      isWritable: (role & 1) !== 0,
    })),
    data: Buffer.from(ix.data),
  });

export async function fund(key, lamports) {
  await local("surfnet_setAccount", [
    toAddress(key),
    {
      lamports,
      owner: toAddress(SystemProgram.programId),
      data: "",
      executable: false,
    },
  ]);
}

export function readData(rpcAccount) {
  assert(rpcAccount?.data?.[1] === "base64");
  return Buffer.from(rpcAccount.data[0], "base64");
}

export async function account(address) {
  return (await local("getAccountInfo", [address, { encoding: "base64" }])).value;
}

export function createLocalChain(evidence, transport = connection) {
  assert.equal(transport.rpcEndpoint, forkUrl, "Transactions require the local validator");
  async function send(
    label,
    payer,
    instructions,
    extraSigners = [],
    lookupTables = [],
    acceptFailure = false,
    tracked,
  ) {
    let entry = tracked?.receipt;
    if (!entry) {
      const { blockhash, lastValidBlockHeight } = await transport.getLatestBlockhash();
      const message = new TransactionMessage({
        payerKey: payer.publicKey,
        recentBlockhash: blockhash,
        // Squads deserializes the whole vault message inside one instruction, so a payday that also settles
        // the short's PnL needs more than the default 32 KiB heap.
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }),
          ComputeBudgetProgram.requestHeapFrame({ bytes: 256 * 1024 }),
          ...instructions,
        ],
      }).compileToV0Message(lookupTables);
      const tx = new VersionedTransaction(message);
      tx.sign([payer, ...extraSigners]);
      entry = { label, signature: getBase58Decoder().decode(tx.signatures[0]) };
      if (tracked) Object.assign(tracked, { receipt: entry, lastValidBlockHeight });
      evidence.transactions.push(entry);
      await transport.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 0 });
    }
    const { signature } = entry;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const result = await transport.getTransaction(signature, {
        commitment: "confirmed",
        maxSupportedTransactionVersion: 0,
      });
      if (result?.meta) {
        Object.assign(entry, {
          slot: result.slot,
          unixTime: result.blockTime,
          error: result.meta.err,
          logs: result.meta.logMessages ?? [],
        });
        console.log(label, signature, result.meta.err ? stringify(result.meta.err) : "ok");
        if (result.meta.err && !acceptFailure) {
          throw new Error(`${label}: ${stringify(result.meta.err)}\n${entry.logs.join("\n")}`);
        }
        return entry;
      }
      await delay(200);
    }
    if (tracked && (await transport.getBlockHeight("confirmed")) > tracked.lastValidBlockHeight) {
      const { value } = await transport.getSignatureStatuses([signature], {
        searchTransactionHistory: true,
      });
      if (!value[0]) tracked.expired = true;
    }
    throw new Error(`${label}: no local transaction receipt for ${signature}`);
  }

  async function traderState(label, address) {
    const raw = await account(address);
    assert.equal(raw?.owner, phoenix.PHOENIX_PROGRAM_ADDRESS);
    const t = phoenix.decodeTrader(readData(raw));
    const state = {
      address,
      authority: t.authority,
      positionAuthority: t.positionAuthority,
      disablePositionAuthoritySwap: t.disablePositionAuthoritySwap,
      traderState: t.state,
      nativeSolLamports: t.nativeSolCollateral,
      positions: t.positions,
    };
    evidence.states[label] = state;
    return state;
  }

  async function grantLocalOnboarding(exchange, onboarderKey) {
    const riskAuthority = exchange.currentAuthorities.riskAuthority;
    const delegatedKey = toAddress(onboarderKey);
    const permissionAccount = await phoenix.getPhoenixPermissionAddress(
      riskAuthority,
      delegatedKey,
      exchange.programId,
    );
    const data = Buffer.alloc(168);
    createHash("sha256").update("account:permission_account").digest().copy(data, 0, 0, 8);
    toKey(riskAuthority).toBuffer().copy(data, 8);
    onboarderKey.toBuffer().copy(data, 40);
    data.writeBigUInt64LE(phoenix.TRADER_ONBOARDING_PERMISSION, 80);
    data.writeBigInt64LE(-1n, 96);
    const decoded = phoenix.decodePermission(data);
    assert.equal(decoded.permissionAuthority, riskAuthority);
    assert.equal(decoded.delegatedKey, delegatedKey);
    assert.equal(decoded.permission, phoenix.TRADER_ONBOARDING_PERMISSION);
    assert.equal(decoded.allowedSignerActions, -1n);
    await local("surfnet_setAccount", [
      permissionAccount,
      {
        owner: exchange.programId,
        lamports: await connection.getMinimumBalanceForRentExemption(data.length),
        executable: false,
        data: data.toString("hex"),
      },
    ]);
    evidence.states.onboardingPermission = { address: permissionAccount, ...decoded };
    return permissionAccount;
  }

  /**
   * Creates a three-of-five multisig. An optional keeper joins as a member that can only propose and execute:
   * it prepares each payday on its date and executes what the voting members approved, but it cannot vote.
   */
  async function createMultisig(members, vaultLamports = 15_000_000_000, keeper) {
    const creator = members[0];
    const [multisigPda] = squads.getMultisigPda({ createKey: creator.publicKey });
    const [vaultPda] = squads.getVaultPda({ multisigPda, index: 0 });
    const [configAddress] = squads.getProgramConfigPda({});
    const config = await squads.accounts.ProgramConfig.fromAccountAddress(connection, configAddress);
    const { Permission, Permissions } = squads.types;
    const create = squads.instructions.multisigCreateV2({
      treasury: config.treasury,
      creator: creator.publicKey,
      multisigPda,
      configAuthority: null,
      threshold: 3,
      members: [
        ...members.map(({ publicKey }) => ({ key: publicKey, permissions: Permissions.all() })),
        ...(keeper
          ? [
              {
                key: keeper.publicKey,
                permissions: Permissions.fromPermissions([Permission.Initiate, Permission.Execute]),
              },
            ]
          : []),
      ],
      timeLock: 0,
      createKey: creator.publicKey,
      rentCollector: null,
    });
    await send("squads.create", creator, [create]);
    await fund(vaultPda, vaultLamports);
    const m = await squads.accounts.Multisig.fromAccountAddress(connection, multisigPda);
    assert.equal(m.threshold, 3);
    assert.equal(m.members.length, members.length + (keeper ? 1 : 0));
    evidence.states.multisig = {
      address: toAddress(multisigPda),
      vault: toAddress(vaultPda),
      threshold: m.threshold,
      members: members.map(({ publicKey }) => toAddress(publicKey)),
      ...(keeper && {
        keeper: toAddress(keeper.publicKey),
        permissions: Object.fromEntries(
          m.members.map(({ key, permissions }) => [toAddress(key), permissions.mask]),
        ),
      }),
    };
    return { multisigPda, vaultPda, members, keeper };
  }

  async function propose(label, multisig, instructions, lookupTables = []) {
    const { multisigPda, vaultPda, members } = multisig;
    const creator = multisig.keeper ?? members[0];
    const state = await squads.accounts.Multisig.fromAccountAddress(connection, multisigPda);
    const transactionIndex = BigInt(state.transactionIndex.toString()) + 1n;
    const tableKeys = new Set(lookupTables.flatMap((table) => table.state.addresses.map(toAddress)));
    const uniqueKeys = new Map(
      instructions
        .flatMap(({ keys }) => keys)
        .filter(({ isSigner, pubkey }) => !isSigner && !tableKeys.has(toAddress(pubkey)))
        .map(({ pubkey }) => [toAddress(pubkey), pubkey]),
    );
    let activeTables = lookupTables;
    if (uniqueKeys.size > 10) {
      const recentSlot = await connection.getSlot();
      const [create, table] = AddressLookupTableProgram.createLookupTable({
        authority: creator.publicKey,
        payer: creator.publicKey,
        recentSlot,
      });
      await send(`${label}.table`, creator, [create]);
      const addresses = [...uniqueKeys.values()];
      for (let offset = 0; offset < addresses.length; offset += 20) {
        await send(`${label}.table.extend`, creator, [
          AddressLookupTableProgram.extendLookupTable({
            authority: creator.publicKey,
            payer: creator.publicKey,
            lookupTable: table,
            addresses: addresses.slice(offset, offset + 20),
          }),
        ]);
      }
      const { value } = await connection.getAddressLookupTable(table);
      assert(value?.isActive(), "Local Squads lookup table is unavailable");
      for (let attempt = 0; (await connection.getSlot()) <= value.state.lastExtendedSlot; attempt += 1) {
        assert(attempt < 40, "Local lookup table did not activate");
        await delay(200);
      }
      activeTables = [...lookupTables, value];
    }
    const { blockhash } = await connection.getLatestBlockhash();
    const transactionMessage = new TransactionMessage({
      payerKey: vaultPda,
      recentBlockhash: blockhash,
      instructions,
    });
    const transaction = squads.instructions.vaultTransactionCreate({
      multisigPda,
      transactionIndex,
      creator: creator.publicKey,
      vaultIndex: 0,
      ephemeralSigners: 0,
      transactionMessage,
      addressLookupTableAccounts: activeTables,
    });
    const proposal = squads.instructions.proposalCreate({
      multisigPda,
      transactionIndex,
      creator: creator.publicKey,
    });
    await send(`${label}.propose`, creator, [transaction, proposal]);
    return { label, multisig, transactionIndex, threshold: state.threshold };
  }

  async function approve(proposal, index) {
    const {
      label,
      multisig: { multisigPda, members },
      transactionIndex,
    } = proposal;
    const member = members[index];
    assert(member, "Unknown Squads member");
    return send(`${label}.approve.${index + 1}`, member, [
      squads.instructions.proposalApprove({
        multisigPda,
        transactionIndex,
        member: member.publicKey,
      }),
    ]);
  }

  async function execute(
    proposal,
    {
      signer = proposal.multisig.keeper ?? proposal.multisig.members[0],
      allowError = false,
      suffix = "execute",
    } = {},
  ) {
    const {
      label,
      multisig: { multisigPda },
      transactionIndex,
    } = proposal;
    proposal.executions ??= {};
    const tracked = (proposal.executions[suffix] ??= {});
    if (tracked.receipt?.error === null) return tracked.receipt;
    const execute = tracked.receipt
      ? null
      : await squads.instructions.vaultTransactionExecute({
          connection,
          multisigPda,
          transactionIndex,
          member: signer.publicKey,
        });
    return send(
      `${label}.${suffix}`,
      signer,
      execute ? [execute.instruction] : [],
      [],
      execute?.lookupTableAccounts ?? [],
      allowError,
      tracked,
    );
  }

  async function vote(label, multisig, instructions, acceptFailure = false, lookupTables = []) {
    const proposal = await propose(label, multisig, instructions, lookupTables);
    for (let index = 0; index < proposal.threshold; index += 1) await approve(proposal, index);
    return execute(proposal, { allowError: acceptFailure });
  }

  return { send, traderState, grantLocalOnboarding, createMultisig, vote, propose, approve, execute };
}
