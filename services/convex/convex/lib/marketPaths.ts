// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The readable page address of a market, shared by the backend (snapshot rows carry it) and the app (links, routes):
//   Earn          /earn/<network>/<token>
//   Borrow token  /borrow/<network>/borrowable/<spoke>/<token>
//   Borrow pool   /borrow/<network>/collateral/<spoke>/<pair>
//   Leverage      /leverage/<network>/<spoke>/<pair>?borrow=<debt>
// <network> is the chain's slug ("sepolia") or "sandbox"; <spoke> the Spoke's name as the product shows it, without a
// trailing "LPs"; <pair> the pool's token symbols joined by "-".

import { chainSlug, slugify } from "./format.ts";

export type MarketPathKind = "earn" | "asset" | "pool" | "loop";

export const SANDBOX_NETWORK = "sandbox";

export function networkSegment(chainId: number): string {
  return chainSlug(chainId);
}

/** A Spoke's name as Borrow writes it: a Loop pool's Spoke reads "Dynamic", Aerodrome's concentrated pools "Slipstream", no venue number. */
export function borrowSpokeLabel(label: string): string {
  return label
    .trim()
    .replace(/\bLoop\b/, "Dynamic")
    .replace(/^Aerodrome Concentrated\b/i, "Aerodrome Slipstream")
    .replace(/\b(Concentrated|Slipstream|CL)\s+\d+$/i, "$1")
    .trim();
}

/** The address segment of a Spoke's shown name: "Uniswap v3 Blue-Chip LPs" → "uniswap-v3-blue-chip". */
export function spokeSegment(label: string, product: "borrow" | "loop"): string {
  // A Loop Spoke shown as "Uniswap v4 Leverage Blue-Chip" keeps the address its on-chain name gives ("…-loop-blue-chip"),
  // so links stay the same on every network and after the rename.
  const shown = product === "borrow" ? borrowSpokeLabel(label) : label.trim().replace(/\bLeverage\b/i, "Loop");
  return slugify(shown.replace(/\s+LPs?$/i, ""));
}

export function tokenSegment(symbol: string): string {
  return slugify(symbol);
}

/** "GHO / USDC" or ["GHO", "USDC"] → "gho-usdc". */
export function pairSegment(pair: string | readonly string[]): string {
  const symbols = typeof pair === "string" ? pair.split("/") : pair;
  return symbols.map((symbol) => slugify(symbol)).filter(Boolean).join("-");
}

export const marketPath = {
  earn: (network: string, token: string) => `/earn/${network}/${tokenSegment(token)}`,
  asset: (network: string, spoke: string, token: string) => `/borrow/${network}/borrowable/${spoke}/${tokenSegment(token)}`,
  pool: (network: string, spoke: string, pair: string) => `/borrow/${network}/collateral/${spoke}/${pair}`,
  /** Without the debt: a Loop pool's page for one debt token adds `?borrow=<debt>` (`loopPathWithDebt`). */
  loop: (network: string, spoke: string, pair: string) => `/leverage/${network}/${spoke}/${pair}`,
};

export function loopPathWithDebt(loopPath: string, debtSymbol: string): string {
  return `${loopPath}?borrow=${tokenSegment(debtSymbol)}`;
}

/** "0.05%" → "0.05", "Dynamic" → "dynamic": a fee tier as the end of a pair segment. */
export function feeTierSegment(feeTier: string): string {
  return feeTier.trim().replace(/%$/, "").toLowerCase().replace(/[^a-z0-9.]+/g, "-");
}

/**
 * Pools whose addresses would be the same (one Spoke, one pair) and whose fee tiers differ are told apart by the tier
 * at the end of the pair: `/borrow/sepolia/collateral/uniswap-v3-stable/gho-usdc-0.05`. A pair with one tier keeps its
 * plain address, and so do a pool's bands (one tier).
 */
export function withFeeTierWhereShared<T extends { readonly path: string; readonly feeTier?: string | undefined }>(pools: readonly T[]): T[] {
  const tiers = new Map<string, Set<string>>();
  for (const pool of pools) {
    const set = tiers.get(pool.path) ?? new Set<string>();
    if (pool.feeTier) set.add(feeTierSegment(pool.feeTier));
    tiers.set(pool.path, set);
  }
  return pools.map((pool) => {
    const shared = (tiers.get(pool.path)?.size ?? 0) > 1;
    if (!shared || !pool.feeTier) return pool;
    const [base, query] = pool.path.split("?");
    return { ...pool, path: `${base}-${feeTierSegment(pool.feeTier)}${query ? `?${query}` : ""}` };
  });
}

/** A market's pool fee tier ("0.05%") from the end of its listed name ("uni-USDC-USDS-500"); undefined when the name gives none. */
export function feeTierOfMarketName(name: string | undefined): string | undefined {
  const fee = Number(/-(\d+)$/.exec(name ?? "")?.[1]);
  if (!Number.isInteger(fee) || fee <= 0 || fee >= 1_000_000) return undefined;
  return `${Number((fee / 10_000).toFixed(4))}%`;
}
