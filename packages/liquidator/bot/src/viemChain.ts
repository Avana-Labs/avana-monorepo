// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The `Chain` surface on viem clients.

import { type Address, type LocalAccount, createPublicClient, createWalletClient, defineChain, http, TransactionReceiptNotFoundError } from "viem";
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
 * each `eth_call`, so one pass over hundreds of accounts costs one call, not hundreds (16 Dec: the keeper's separate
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
  const submit: NonNullable<Chain["submit"]> = async (c) => {
    const { request } = await pub.simulateContract({ ...c, account: signer } as never);
    return wallet.writeContract(request as never);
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
      if (receipt.status !== "success") throw new Error(`transaction ${hash} reverted`);
      return hash;
    },
    submit,
    async receipt(hash) {
      try { return (await pub.getTransactionReceipt({ hash })).status; }
      catch (error) {
        if (error instanceof TransactionReceiptNotFoundError) return "pending";
        throw error;
      }
    },
  };
}
