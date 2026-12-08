// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The chains the services can run on, by chain ID. A service runs on one chain: the release manifest (AVANA_MANIFEST)
// names it, and the environment names its node (RPC_URL, RPC_URL_FALLBACK, RPC_URL_WS; env.ts). The names are the same
// on every deployment and on a local run; only the manifest and the URLs differ.

export interface ChainInfo {
  readonly id: number;
  /** The chain's name in the indexer's Ponder config and its `publicClients`: `chain<id>`. */
  readonly key: string;
  /** Block time in seconds; sets the 3-block liquidation deadline (REQ-SWAP-074) and the M-09 block counts. */
  readonly blockTimeSeconds: number;
  /** True on an L2 run by a sequencer, with a sequencer-uptime feed (recorded in the ParameterStore). */
  readonly hasSequencer: boolean;
  /** Ethereum-like chains send to builder endpoints; Base-like chains send to the sequencer endpoint (no public mempool). */
  readonly privateFlow: "builders" | "sequencer";
}

/**
 * Chain IDs of development nodes (anvil). Only there does the keeper sign from a local keystore and the indexer follow
 * every Hub's `AddSpoke`; a published deployment never runs on one.
 */
export const DEV_CHAIN_IDS: ReadonlySet<number> = new Set([31337, 31338]);
export const isDevChain = (c: Pick<ChainInfo, "id">) => DEV_CHAIN_IDS.has(c.id);

/**
 * Multicall3, at the same address on every chain the services read (deployed by its keyless transaction; placed at the
 * same address on a local anvil node). Passed explicitly to every `multicall`, because viem's chain definition for
 * anvil names none.
 */
export const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;

const ETHEREUM_LIKE = { blockTimeSeconds: 12, hasSequencer: false, privateFlow: "builders" } as const;
const BASE_LIKE = { blockTimeSeconds: 2, hasSequencer: true, privateFlow: "sequencer" } as const;

/** Each supported chain ID with its block time and transaction flow; 31337 runs like Ethereum and 31338 like Base. */
const PROFILES: Readonly<Record<number, Omit<ChainInfo, "id" | "key">>> = {
  1: ETHEREUM_LIKE,
  8453: BASE_LIKE,
  11155111: ETHEREUM_LIKE,
  84532: BASE_LIKE,
  31337: ETHEREUM_LIKE,
  31338: BASE_LIKE,
};

/** Every supported chain ID, in the order of the table above. */
export const SUPPORTED_CHAIN_IDS: readonly number[] = Object.keys(PROFILES).map(Number);

export function chainById(id: number): ChainInfo {
  const profile = PROFILES[id];
  if (!profile) throw new Error(`unsupported chain ${id}`);
  return { id, key: `chain${id}`, ...profile };
}

/** Number of blocks covering `seconds` on a chain, rounded up. */
export function blocksFor(chain: ChainInfo, seconds: number): number {
  return Math.ceil(seconds / chain.blockTimeSeconds);
}
