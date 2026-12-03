// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The markets a local faucet grant gives LP on (webapp-faucet.ts): one market per AMM venue of the deployment, each
// receiving a free and a pledged position, as the faucet always has; plus, when none of those is a Loop market, one
// free LoopHook position so every wallet can try Loop. Pure choices, so faucet-lp.test.ts checks them without a chain.

/** The fields of a listed market (scenarios/market.ts Market) the choice reads. */
export interface LpMarket {
  readonly name: string;
  readonly kind: string;
  readonly integrationKind: string;
  readonly poolId: string;
  readonly token0: string;
  readonly token1: string;
}

/** The venues in grant order. */
export const VENUES = ["uniswap-v3", "slipstream", "uniswap-v4", "uniswap-v2"] as const;
/** The pair every pick prefers: the Stable USDC/USDT pair (the Loop market's debt is GHO). */
const PREFERRED_PAIR = "USDC/USDT";

/**
 * Per venue present, its Full range market (else its Custom range one) on the USDC/USDT pair first; on Uniswap v4 a
 * hookless pool before a LoopHook pool, so the full world keeps its v4 Borrow market and the small world (whose only v4
 * pool is the LoopHook pool) uses its Loop market. `loop` is the extra free LoopHook position: the USDC/USDT Loop
 * market (Custom range first) when no venue pick is a Loop market, else undefined.
 */
export function chooseLpMarkets<M extends LpMarket>(markets: readonly M[], loopPoolIds: readonly string[], sym: (token: string) => string): { venues: M[]; loop?: M } {
  const loopIds = new Set(loopPoolIds.map((id) => id.toLowerCase()));
  const isLoop = (m: M) => m.integrationKind === "uniswap-v4" && loopIds.has(m.poolId.toLowerCase());
  const pair = (m: M) => [sym(m.token0), sym(m.token1)].sort().join("/");
  const best = (list: M[], score: (m: M) => number) => [...list].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))[0];
  const venues = VENUES.flatMap((venue) => {
    const pick = best(markets.filter((m) => m.integrationKind === venue), (m) =>
      (pair(m) === PREFERRED_PAIR ? 0 : 100) + (isLoop(m) ? 10 : 0) + (m.kind === "full-range" ? 0 : 1));
    return pick ? [pick] : [];
  });
  const loop = venues.some(isLoop)
    ? undefined
    : best(markets.filter(isLoop), (m) => (pair(m) === PREFERRED_PAIR ? 0 : 100) + (m.kind === "custom-range" ? 0 : 1));
  return { venues, ...(loop ? { loop } : {}) };
}
