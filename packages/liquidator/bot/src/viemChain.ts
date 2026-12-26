// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The `Chain` surface on viem clients.

import { type Address, type Hash, type LocalAccount, createNonceManager, createPublicClient, createWalletClient, defineChain, http, TransactionReceiptNotFoundError } from "viem";
import { adapterAbi } from "./abis.ts";
import type { Chain } from "./chain.ts";

/** Multicall3's canonical address, on the chains where it is deployed (a local node may not have it). */
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
const MULTICALL3_CHAINS: ReadonlySet<number> = new Set([1, 8453, 11155111, 84532]);
/** Calldata bytes viem puts in one Multicall3 call before it starts another. */
const MULTICALL_BYTES = 16_384;
/** Health reads (`getUserAccountData(address)`: a 4-byte selector and one 32-byte word) that fit in one such call. */
export const HEALTH_READS_PER_CALL = Math.floor(MULTICALL_BYTES / 36);

/**
 * Reads issued in the same tick go out as one Multicall3 `eth_call` where the chain has Multicall3: an RPC plan bills
 * each `eth_call`, so one pass over hundreds of accounts costs one call, not hundreds (the keeper's separate
 * reads spent most of the plan).
 */
export function multicallBatch(chainId: number) {
  return MULTICALL3_CHAINS.has(chainId)
    ? { contracts: { multicall3: { address: MULTICALL3 } }, batch: { multicall: { batchSize: MULTICALL_BYTES, wait: 5 } } as const }
    : { contracts: {}, batch: undefined };
}

export function viemChain(rpcUrl: string, chainId: number, signer: LocalAccount): Chain {
  const mc = multicallBatch(chainId);
  const chain = defineChain({ id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } }, contracts: mc.contracts });
  const pub = createPublicClient({ chain, transport: http(rpcUrl, { batch: { batchSize: 64, wait: 5 } }), ...(mc.batch ? { batch: mc.batch } : {}) });
  const wallet = createWalletClient({ chain, transport: http(rpcUrl), account: signer });
  // One nonce manager for every send of the signer (liquidations, approvals, supply syncs, inventory approvals): sends
  // close together never take the same nonce while the node's pending count lags. Past NONCE_MEMORY_MS the node's
  // pending count is taken again, so a dropped transaction's nonce is reused instead of leaving a gap.
  const nonces = createNonceManager({ source: { get: ({ address }) => pub.getTransactionCount({ address, blockTag: "pending" }), set() {} } });
  const who = { address: signer.address, chainId };
  let lastNonceAt = 0;
  const mined = () => pub.getTransactionCount({ address: signer.address, blockTag: "latest" });
  /** Nonce and fees of each transaction sent and not yet seen mined, for a replacement or a cancel. */
  const sent = new Map<Hash, Sent>();
  /** The old transaction's nonce at fees above its own, while that nonce is still open; else null. */
  async function replacing(hash: Hash | undefined): Promise<Sent | null> {
    const old = hash ? sent.get(hash) : undefined;
    if (!old || (await mined()) > old.nonce) return null;
    const fees = await pub.estimateFeesPerGas();
    return { nonce: old.nonce, maxFeePerGas: max(fees.maxFeePerGas, bump(old.maxFeePerGas)), maxPriorityFeePerGas: max(fees.maxPriorityFeePerGas, bump(old.maxPriorityFeePerGas)) };
  }
  async function fresh(): Promise<Sent> {
    const now = Date.now();
    if (now - lastNonceAt > NONCE_MEMORY_MS) nonces.reset(who);
    lastNonceAt = now;
    const [nonce, fees] = await Promise.all([nonces.consume({ ...who, client: pub }), pub.estimateFeesPerGas()]).catch((error: unknown) => {
      nonces.reset(who);
      throw error;
    });
    return { nonce, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas };
  }
  async function broadcast(tx: Sent, isFresh: boolean, write: (tx: Sent) => Promise<Hash>, replaces?: Hash): Promise<Hash> {
    try {
      const hash = await write(tx);
      if (replaces) sent.delete(replaces);
      if (sent.size >= SENT_KEPT) sent.delete(sent.keys().next().value!);
      sent.set(hash, tx);
      return hash;
    } catch (error) {
      if (isFresh) nonces.reset(who);
      throw error;
    }
  }
  const submit: NonNullable<Chain["submit"]> = async (c, replaces) => {
    const { request } = await pub.simulateContract({ ...c, account: signer } as never);
    const replacement = await replacing(replaces);
    const write = (tx: Sent) => wallet.writeContract({ ...(request as object), ...tx } as never);
    return replacement ? broadcast(replacement, false, write, replaces) : broadcast(await fresh(), true, write);
  };
  return {
    getBlockNumber: () => pub.getBlockNumber(),
    async getAccountCreatedLogs(adapter, fromBlock, toBlock) {
      const logs = await pub.getContractEvents({ address: adapter as Address | Address[], abi: adapterAbi, eventName: "AccountCreated", fromBlock, toBlock });
      return logs.map((l) => ({ account: l.args.account!, marketId: l.args.marketId!, adapter: l.address }));
    },
    read: (c) => pub.readContract(c as never) as never,
    async simulate(c) {
      const { result } = await pub.simulateContract({ ...c, account: c.account } as never);
      return result as never;
    },
    async send(c) {
      const hash = await submit(c);
      const receipt = await pub.waitForTransactionReceipt({ hash });
      sent.delete(hash);
      if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
      return hash;
    },
    submit,
    async receipt(hash) {
      try {
        const { status } = await pub.getTransactionReceipt({ hash });
        sent.delete(hash);
        return status;
      } catch (error) {
        if (error instanceof TransactionReceiptNotFoundError) return "pending";
        throw error;
      }
    },
    async nonceUsed(hash) {
      const tx = sent.get(hash);
      if (!tx) return false;
      return (await mined()) > tx.nonce;
    },
    async cancel(hash) {
      const replacement = await replacing(hash);
      sent.delete(hash);
      if (!replacement) return null;
      return broadcast(replacement, false, (tx) => wallet.sendTransaction({ to: signer.address, value: 0n, ...tx } as never));
    },
  };
}

type Sent = { nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
const NONCE_MEMORY_MS = 30_000;
const SENT_KEPT = 1_000;
const max = (a: bigint, b: bigint) => (a > b ? a : b);
/** Above the 10 % a node asks of a replacement. */
const bump = (fee: bigint) => (fee * 9n) / 8n + 1n;
