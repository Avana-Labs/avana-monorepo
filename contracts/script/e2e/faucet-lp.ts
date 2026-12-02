// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The LP a local faucet grant gives (webapp-faucet.ts): one LoopHook Uniswap v4 position for a Loop market and one
// collateral position for a Borrow market, each worth about LP_USD_EACH of each of its two tokens, left unpledged in
// the wallet so the user pledges it in the app. Pure choices, so faucet-lp.test.ts checks them without a chain.

/** USD of each token per position: about $1,500 a position. */
export const LP_USD_EACH = 750n;

/** The fields of a listed market (scenarios/market.ts Market) the choice reads. */
export interface LpMarket {
  readonly name: string;
  readonly kind: string;
  readonly integrationKind: string;
  readonly poolId: string;
  readonly token0: string;
  readonly token1: string;
}

/** Borrow venues the faucet can mint on, in order of preference (a Uniswap v2 market needs its wrapper: not here). */
const BORROW_VENUES = ["uniswap-v3", "uniswap-v4", "slipstream"];
/** The pair both positions prefer: the Stable USDC/USDT pair, whose Loop debt is GHO. */
const PREFERRED_PAIR = "USDC/USDT";

const pairOf = (m: LpMarket, sym: (token: string) => string) => [sym(m.token0), sym(m.token1)].sort().join("/");

/**
 * The Loop market: a Uniswap v4 market on a LoopHook pool (`loopPoolIds`, loop-hook.json's PoolIds), the USDC/USDT
 * pool first, its Custom range market first. The Borrow market: a market on any other pool, USDC/USDT first, then by
 * venue (Uniswap v3, hookless Uniswap v4, Slipstream), its Full range market first. Either is undefined when none fits.
 */
export function chooseLpMarkets<M extends LpMarket>(markets: readonly M[], loopPoolIds: readonly string[], sym: (token: string) => string): { loop?: M; borrow?: M } {
  const loopIds = new Set(loopPoolIds.map((id) => id.toLowerCase()));
  const isLoop = (m: M) => m.integrationKind === "uniswap-v4" && loopIds.has(m.poolId.toLowerCase());
  const rank = (m: M, kindFirst: string, venue: number) =>
    (pairOf(m, sym) === PREFERRED_PAIR ? 0 : 100) + venue * 10 + (m.kind === kindFirst ? 0 : 1);
  const best = (list: M[], score: (m: M) => number) => [...list].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))[0];
  const loop = best(markets.filter(isLoop), (m) => rank(m, "custom-range", 0));
  const borrow = best(
    markets.filter((m) => !isLoop(m) && BORROW_VENUES.includes(m.integrationKind)),
    (m) => rank(m, "full-range", BORROW_VENUES.indexOf(m.integrationKind)),
  );
  return { ...(loop ? { loop } : {}), ...(borrow ? { borrow } : {}) };
}
