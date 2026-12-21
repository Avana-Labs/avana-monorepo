// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Convex's own RPC (README, "Scheduled pull": hashes are checked against it, never against the indexer's), from
// the Convex environment variables `RPC_<CHAIN>` and `RPC_<CHAIN>_FALLBACK`. One Convex deployment may serve several
// chains (AVANA_CHAIN_IDS), so each chain keeps its own pair of names here; the off-chain services, which run on one
// chain each, read RPC_URL and RPC_URL_FALLBACK instead (@avana/services-common/env).

import { createPublicClient, fallback, http, type PublicClient } from "viem";
import { MULTICALL3_ADDRESS, chainById } from "@avana/services-common/chains";
import { optionalEnv, requireEnv } from "@avana/services-common/env";
import type { CallResult, ContractCall, ViewClient } from "@avana/services-common/views";

/** The `<CHAIN>` of each chain's variables, by chain ID. */
const CHAIN_SUFFIX: Readonly<Record<number, string>> = { 1: "MAINNET", 8453: "BASE", 11155111: "SEPOLIA", 84532: "BASE_SEPOLIA" };

/**
 * The free public node each test network is read from first (PublicNode: no account, shared and rate-limited); the
 * deployment's own nodes answer what it refuses. `RPC_<CHAIN>_FREE` names another one. A main network has none here.
 */
const PUBLIC_NODES: Readonly<Record<number, string>> = { 11155111: "https://ethereum-sepolia-rpc.publicnode.com" };
/** The most addresses one log request may name on a free node. */
export const LOG_ADDRESSES = 10;

/**
 * The `<CHAIN>` naming a chain's RPC variables. A development node (31337, 31338) is read under the names of the chain
 * it stands in for: the one whose `CHAIN_ID_<CHAIN>` is set to its ID.
 */
export function rpcSuffix(chainId: number, env: Readonly<Record<string, string | undefined>> = process.env): string {
  chainById(chainId);
  const own = CHAIN_SUFFIX[chainId];
  const standIn = Object.values(CHAIN_SUFFIX).find((s) => env[`CHAIN_ID_${s}`]?.trim() === String(chainId));
  const suffix = standIn ?? own;
  if (!suffix) throw new Error(`unsupported chain ${chainId}`);
  return suffix;
}

export function rpcClient(chainId: number): PublicClient {
  const suffix = rpcSuffix(chainId);
  // Tried in order (viem's fallback): each variable may list several URLs, comma-separated, so a free endpoint can go
  // first and the paid one last, serving only what the free one refuses or fails.
  const urls = [optionalEnv(process.env, `RPC_${suffix}_FREE`) ?? PUBLIC_NODES[chainId], requireEnv(process.env, `RPC_${suffix}`), optionalEnv(process.env, `RPC_${suffix}_FALLBACK`)]
    .filter((u): u is string => u !== undefined)
    .flatMap((u) => u.split(",").map((x) => x.trim()).filter(Boolean));
  // Reads issued together leave as one Multicall3 eth_call on the public chains (an RPC plan bills each eth_call).
  const multicall = chainId in CHAIN_SUFFIX;
  return createPublicClient({
    ...(multicall
      ? {
          chain: { id: chainId, name: `chain-${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: urls } }, contracts: { multicall3: { address: MULTICALL3_ADDRESS } } },
          batch: { multicall: { batchSize: MULTICALL_BATCH_BYTES, wait: 5 } },
        }
      : {}),
    // One retry each, then the next: viem's defaults sent a request's body up to 16 times to a node over its quota, and
    // every byte sent is billed.
    transport: fallback(urls.map((u) => http(u, { retryCount: 1 })), { retryCount: 0 }),
  }) as PublicClient;
}

/**
 * Calldata bytes per multicall eth_call. viem's default (1,024) splits one batch of the snapshot into several requests;
 * 8,192 bytes keeps each batch to one or two while bounding the gas of one `aggregate3` of view calls.
 */
export const MULTICALL_BATCH_BYTES = 8_192;

/** A multicall pinned to one block, for the snapshot reader. */
export function pinnedViews(client: PublicClient, blockNumber: bigint): ViewClient {
  return {
    multicall: async (calls: readonly ContractCall[]) =>
      (await client.multicall({ contracts: calls as never, allowFailure: true, blockNumber, multicallAddress: MULTICALL3_ADDRESS, batchSize: MULTICALL_BATCH_BYTES })) as unknown as readonly CallResult[],
  };
}
