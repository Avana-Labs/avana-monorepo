// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The contracts the app's on-chain swap provider quotes and routes through, from the release manifest's `external`
// list: each venue's router and quoter, Permit2, the chain's tokens by symbol, and the manifest's `pools` the swap can
// route through. A venue is listed only when the manifest names both its contracts.

export interface ExternalEntry {
  readonly group: string;
  readonly name: string;
  readonly address: string;
  readonly standIn: boolean;
}

export type SwapVenue = "uniswap-v3" | "uniswap-v4" | "slipstream";

/**
 * Manifest names of each venue's router and quoter, the first listed name winning: the stack names the Universal
 * Router "UniversalRouter" (the release's manifest.json), older manifests "UniswapV4UniversalRouter".
 */
export const SWAP_VENUE_CONTRACTS: Readonly<Record<SwapVenue, { group: string; routers: readonly string[]; quoters: readonly string[] }>> = {
  "uniswap-v3": { group: "uniswap-v3", routers: ["UniswapV3SwapRouter", "SwapRouter02"], quoters: ["UniswapV3QuoterV2", "QuoterV2"] },
  "uniswap-v4": { group: "uniswap-v4", routers: ["UniversalRouter", "UniswapV4UniversalRouter"], quoters: ["UniswapV4Quoter", "V4Quoter"] },
  slipstream: { group: "slipstream", routers: ["SlipstreamSwapRouter"], quoters: ["SlipstreamQuoterV2"] },
};

/** The address of the first of `names` the manifest lists in `group`. */
export function externalAddress(external: readonly Pick<ExternalEntry, "group" | "name" | "address">[], group: string, names: readonly string[]): string | undefined {
  for (const name of names) {
    const hit = external.find((e) => e.group === group && e.name === name);
    if (hit) return hit.address;
  }
  return undefined;
}

/** A pool the swap provider routes through, as the web app reads it (`ManifestSwapPool`). */
export type SwapPool =
  | { venue: "uniswap-v4"; currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string }
  | { venue: "uniswap-v3"; token0: string; token1: string; fee: number };

type ManifestPool = { venue?: unknown; currency0?: unknown; currency1?: unknown; fee?: unknown; tickSpacing?: unknown; hooks?: unknown };

const isAddress = (x: unknown): x is string => typeof x === "string" && /^0x[0-9a-fA-F]{40}$/.test(x);

/**
 * The manifest's `pools` the swap provider can quote (v3 and v4; v2 pools are not routed), addresses lowercased. A v4
 * pool needs its tick spacing and hooks to form its key; one without them is left out.
 */
export function swapPoolsOfManifest(pools: readonly ManifestPool[]): SwapPool[] {
  return pools.flatMap((p): SwapPool[] => {
    if (!isAddress(p.currency0) || !isAddress(p.currency1) || typeof p.fee !== "number") return [];
    const [c0, c1] = [p.currency0.toLowerCase(), p.currency1.toLowerCase()];
    if (p.venue === "uniswap-v4") {
      if (typeof p.tickSpacing !== "number" || !isAddress(p.hooks)) return [];
      return [{ venue: "uniswap-v4", currency0: c0, currency1: c1, fee: p.fee, tickSpacing: p.tickSpacing, hooks: p.hooks.toLowerCase() }];
    }
    if (p.venue === "uniswap-v3") return [{ venue: "uniswap-v3", token0: c0, token1: c1, fee: p.fee }];
    return [];
  });
}

export interface SwapContracts {
  readonly chainId: number;
  /** Chainlink native/USD feed (8 decimals), to value gas. */
  readonly nativeUsdFeed: string;
  readonly venues: readonly { readonly venue: SwapVenue; readonly router: string; readonly quoter: string }[];
  /** The chain's tokens, named by symbol in the manifest's "token" group. */
  readonly tokens: readonly { readonly symbol: string; readonly address: string }[];
  /** Permit2: the "uniswap-v4" group's, else the Avana routers'; null with neither. */
  readonly permit2: string | null;
  /** The v3 QuoterV2, served even without a v3 router (the Universal Router routes v3 too); null without one. */
  readonly v3Quoter: string | null;
  readonly pools: readonly SwapPool[];
}

export function swapContracts(
  chainId: number,
  nativeUsdFeed: string,
  external: readonly ExternalEntry[],
  extras: { pools?: readonly SwapPool[]; routersPermit2?: string } = {},
): SwapContracts {
  const venues = (Object.keys(SWAP_VENUE_CONTRACTS) as SwapVenue[]).flatMap((venue) => {
    const c = SWAP_VENUE_CONTRACTS[venue];
    const router = externalAddress(external, c.group, c.routers);
    const quoter = externalAddress(external, c.group, c.quoters);
    return router && quoter ? [{ venue, router, quoter }] : [];
  });
  const tokens = external.filter((e) => e.group === "token").map((e) => ({ symbol: e.name, address: e.address }));
  const permit2 = externalAddress(external, "uniswap-v4", ["Permit2"]) ?? extras.routersPermit2 ?? null;
  const v3 = SWAP_VENUE_CONTRACTS["uniswap-v3"];
  const v3Quoter = externalAddress(external, v3.group, v3.quoters) ?? null;
  return { chainId, nativeUsdFeed, venues, tokens, permit2, v3Quoter, pools: extras.pools ?? [] };
}
