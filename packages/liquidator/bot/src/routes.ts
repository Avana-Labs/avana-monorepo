// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The route each seized pool token is sold along on the flash path. A route set in `LIQUIDATION_BOT_SWAP_ROUTES` for
// the pair is used as it is (v3, v4 or both). Otherwise, with a V4Quoter configured, the route is found as the
// webapp's routed Loops find theirs: the best V4Quoter output among the direct hop and every two-hop path through one
// connector (the market's tokens, the Spoke's debt assets and `LIQUIDATION_BOT_ROUTE_CONNECTORS`), over Uniswap's
// hookless v4 fee tiers and the market's own v4 pool. So GHO debt reaches a pool token through the GHO/USDC or GHO/USDT
// v4 pool, and cbBTC reaches WBTC through the cbBTC/WBTC pool. A found route is kept for `ttlMs`.

import { type Address, type Hex, getAddress, zeroAddress } from "viem";
import { erc20Abi, v4QuoterAbi } from "./abis.ts";
import type { Chain } from "./chain.ts";
import type { Hop, Route } from "./swaps.ts";

/** Uniswap's hookless v4 pools tried for each hop, by fee and tick spacing. */
export const V4_POOL_KEYS: readonly { readonly fee: number; readonly tickSpacing: number }[] = [
  { fee: 100, tickSpacing: 1 },
  { fee: 500, tickSpacing: 10 },
  { fee: 3_000, tickSpacing: 60 },
  { fee: 10_000, tickSpacing: 200 },
];

/** A market's own Uniswap v4 pool (`LPVault.poolKey`). */
export interface PoolKey {
  readonly currency0: Address;
  readonly currency1: Address;
  readonly fee: number;
  readonly tickSpacing: number;
  readonly hooks: Address;
}

export interface RouteContext {
  /** Tokens a two-hop route may pass through. */
  readonly connectors: readonly Address[];
  /** The market's own v4 pool, tried as a hop between its two tokens; null for other integrations. */
  readonly marketPool: PoolKey | null;
}

const lower = (a: string) => a.toLowerCase();

/** `0xIn>v3:500>0xMid>v4:100:1>0xOut` (a v4 hop is `v4:fee:tickSpacing` or `v4:fee:tickSpacing:hooks`), comma-separated. */
export function parseRoutes(s: string | undefined): Route[] {
  if (!s) return [];
  return s.split(",").map((text) => {
    const parts = text.trim().split(">");
    const isAddress = (x: string | undefined): x is Address => !!x && /^0x[0-9a-fA-F]{40}$/.test(x);
    if (parts.length < 3 || parts.length % 2 === 0 || !isAddress(parts[0])) throw new Error(`bad swap route "${text}"`);
    const hops: Hop[] = [];
    for (let i = 1; i < parts.length; i += 2) {
      const [kind, ...rest] = parts[i]!.split(":");
      const tokenOut = parts[i + 1];
      if (!isAddress(tokenOut) || !rest.every((x, j) => (kind === "v4" && j === 2 ? isAddress(x) : /^-?\d+$/.test(x)))) throw new Error(`bad swap route "${text}"`);
      if (kind === "v3" && rest.length === 1) hops.push({ kind: "v3", tokenOut: getAddress(tokenOut), fee: Number(rest[0]) });
      else if (kind === "v4" && (rest.length === 2 || rest.length === 3)) hops.push({ kind: "v4", tokenOut: getAddress(tokenOut), fee: Number(rest[0]), tickSpacing: Number(rest[1]), hooks: rest[2] ? getAddress(rest[2]) : zeroAddress });
      else throw new Error(`bad swap route "${text}"`);
    }
    return { tokenIn: getAddress(parts[0]), hops };
  });
}

type HopKey = { fee: number; tickSpacing: number; hooks: Address };
type QuotePath = { intermediateCurrency: Address; fee: number; tickSpacing: number; hooks: Address; hookData: Hex }[];

export class RouteFinder {
  private readonly cache = new Map<string, { at: number; route: Route | null }>();

  constructor(
    private readonly chain: Pick<Chain, "read">,
    private readonly configured: readonly Route[],
    private readonly quoter: Address | undefined,
    private readonly ttlMs = 600_000,
    private readonly clock: () => number = Date.now,
  ) {}

  /** The route from `tokenIn` to `tokenOut`, or null when none is set or quotes. */
  async route(tokenIn: Address, tokenOut: Address, ctx: RouteContext): Promise<Route | null> {
    const set = this.configured.find((r) => lower(r.tokenIn) === lower(tokenIn) && lower(r.hops[r.hops.length - 1]!.tokenOut) === lower(tokenOut));
    if (set) return set;
    if (!this.quoter) return null;
    const key = [tokenIn, tokenOut, ctx.marketPool ? `${ctx.marketPool.fee}:${ctx.marketPool.tickSpacing}:${ctx.marketPool.hooks}` : "", ...ctx.connectors].map(lower).join("|");
    const kept = this.cache.get(key);
    if (kept && this.clock() - kept.at < this.ttlMs) return kept.route;
    const route = await this.discover(this.quoter, tokenIn, tokenOut, ctx);
    this.cache.set(key, { at: this.clock(), route });
    return route;
  }

  private async discover(quoter: Address, tokenIn: Address, tokenOut: Address, ctx: RouteContext): Promise<Route | null> {
    const hops = (a: Address, b: Address): HopKey[] => {
      const hookless = V4_POOL_KEYS.map((k) => ({ ...k, hooks: zeroAddress as Address }));
      const m = ctx.marketPool;
      const pair = new Set([lower(a), lower(b)]);
      const own = m && pair.has(lower(m.currency0)) && pair.has(lower(m.currency1)) && pair.size === 2 ? [{ fee: m.fee, tickSpacing: m.tickSpacing, hooks: m.hooks }] : [];
      return [...own, ...hookless];
    };
    const step = (h: HopKey, to: Address) => ({ intermediateCurrency: to, fee: h.fee, tickSpacing: h.tickSpacing, hooks: h.hooks, hookData: "0x" as Hex });
    const candidates: QuotePath[] = hops(tokenIn, tokenOut).map((h) => [step(h, tokenOut)]);
    const seen = new Set<string>();
    for (const c of ctx.connectors) {
      if (seen.has(lower(c)) || lower(c) === lower(tokenIn) || lower(c) === lower(tokenOut)) continue;
      seen.add(lower(c));
      for (const first of hops(tokenIn, c)) for (const second of hops(c, tokenOut)) candidates.push([step(first, c), step(second, tokenOut)]);
    }
    // One whole token: the route with the best price; the depth at the sold amount is the simulation's to judge.
    const decimals = await this.chain.read<number>({ address: tokenIn, abi: erc20Abi, functionName: "decimals" });
    const exactAmount = 10n ** BigInt(decimals);
    const quotes = await Promise.all(candidates.map(async (path) => {
      try {
        const [amountOut] = await this.chain.read<readonly [bigint, bigint]>({ address: quoter, abi: v4QuoterAbi, functionName: "quoteExactInput", args: [{ exactCurrency: tokenIn, path, exactAmount }] });
        return amountOut > 0n ? { path, amountOut } : null;
      } catch {
        return null;
      }
    }));
    let best: { path: QuotePath; amountOut: bigint } | null = null;
    for (const q of quotes) if (q && (!best || q.amountOut > best.amountOut)) best = q;
    if (!best) return null;
    return { tokenIn, hops: best.path.map((p) => ({ kind: "v4" as const, tokenOut: p.intermediateCurrency, fee: p.fee, tickSpacing: p.tickSpacing, hooks: p.hooks })) };
  }
}
