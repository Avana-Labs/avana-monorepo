// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Token prices for the app's price layer: every Hub asset at its Lend Spoke oracle price, the price the pages value
// it at, and each market's vault token at its accepted LP price. A token the protocol does not price (a wallet token
// no Hub lists) takes its DefiLlama price (`tokenPrices`, by symbol, from the token's mainnet counterpart), for display
// only.

import { query, type QueryCtx } from "./_generated/server";
import { checkedRows, loadWorld, priceAsset, symbolOf } from "./model.ts";
import { classifyPriceStatus } from "./tokenPrices.ts";

/** Prices the sampler checked longer ago than this are shown as stale; it runs every 5 minutes. */
const STALE_AFTER_MS = 5 * 60_000;
const INVALID_AFTER_MS = 30 * 60_000;

/** Symbols that name the same price: the app names native ETH "eth" and the Hubs list WETH. */
const SAME_PRICE: Readonly<Record<string, string>> = { eth: "weth", weth: "eth" };

/**
 * The protocol's rows and the `SAME_PRICE` aliases of its symbols, then an external row for each symbol still unpriced,
 * then the alias of an externally priced symbol that has no row of its own. Symbols are lowercase.
 */
export function mergePriceRows<P extends { symbol: string }, E extends { symbol: string }>(protocol: readonly P[], external: readonly E[]): (P | E)[] {
  const out: (P | E)[] = [...protocol];
  const priced = new Set(protocol.map((p) => p.symbol));
  // A protocol price outranks an external one for its alias too: with only the native feed, WETH is ETH's oracle
  // price, not DefiLlama's mainnet quote (anvil showed ETH at $3,000 beside WETH at $1,604).
  for (const [symbol, alias] of Object.entries(SAME_PRICE)) {
    if (priced.has(symbol)) continue;
    const source = protocol.find((r) => r.symbol === alias);
    if (!source) continue;
    out.push({ ...source, symbol });
    priced.add(symbol);
  }
  for (const row of external) {
    if (priced.has(row.symbol)) continue;
    priced.add(row.symbol);
    out.push(row);
  }
  for (const [symbol, alias] of Object.entries(SAME_PRICE)) {
    if (priced.has(symbol)) continue;
    const source = out.find((r) => r.symbol === alias);
    if (source) out.push({ ...source, symbol });
  }
  return out;
}

export const getPriceSnapshot = query({ args: {}, handler: (ctx) => readPriceSnapshot(ctx) });

export async function readPriceSnapshot(ctx: QueryCtx) {
    const w = await loadWorld(ctx);
    const now = Date.now();
    const status = (updatedAt: number) => (now - updatedAt > INVALID_AFTER_MS ? ("invalid" as const) : now - updatedAt > STALE_AFTER_MS ? ("stale" as const) : ("fresh" as const));
    const protocol = [
      // One price per token and chain: a token on several Hubs is priced on the Hub `priceAsset` picks.
      ...w.hubAssets.filter((a) => priceAsset(w, a.chainId, a.underlying) === a).map((a) => ({ symbol: symbolOf(w, a.chainId, a.underlying).toLowerCase(), priceUsd: Number(BigInt(a.priceUsd8)) / 1e8, confidence: 1, source: "lendSpokeOracle" as const, status: status(a.updatedAt), updatedAt: a.updatedAt })),
      ...w.markets.map((m) => ({ symbol: m.symbol.toLowerCase(), priceUsd: Number(BigInt(m.acceptedPrice)) / 1e8, confidence: m.priceAvailable ? 1 : 0.5, source: "lpOracle" as const, status: status(m.updatedAt), updatedAt: m.updatedAt })),
    ];
    // The sampler also reads the deployment's native USD feed for the gas quote.
    // ETH remains priced even when the Hub has no WETH reserve.
    const native = !protocol.some(({ symbol }) => symbol === "eth" || symbol === "weth")
      ? (await ctx.db.query("chainGas").collect()).sort((a, b) => b.updatedAt - a.updatedAt)
        .find((row) => status(row.updatedAt) !== "invalid" && BigInt(row.nativeUsd8) > 0n)
      : undefined;
    const nativeRows = native ? [{
      symbol: "eth", priceUsd: Number(BigInt(native.nativeUsd8)) / 1e8, confidence: 1,
      source: "nativeOracle" as const, updatedAt: native.updatedAt, status: status(native.updatedAt),
    }] : [];
    const constituentRows = w.markets.flatMap((market) => market.active && market.priceAvailable && market.tokenPricesUsd8
      ? market.tokens.flatMap((token, i) => {
        const symbol = symbolOf(w, market.chainId, token).toLowerCase();
        const price = market.tokenPricesUsd8?.[i];
        return price && !symbol.endsWith("…") && status(market.updatedAt) !== "invalid" ? [{
          symbol, priceUsd: Number(BigInt(price)) / 1e8, confidence: 1,
          source: "lpConstituentOracle" as const, updatedAt: market.updatedAt, status: status(market.updatedAt),
        }] : [];
      }) : []).sort((a, b) => b.updatedAt - a.updatedAt);
    // An unchanged quote is not rewritten (`upsertPrices`), so a row is as recent as the provider's last check. A coin
    // missing from that check's response keeps the check's time too; these prices are for display only.
    const checkedAt = (await ctx.db.query("oracleProviderHealth").withIndex("by_kind", (q) => q.eq("kind", "prices")).unique())?.checkedAt ?? 0;
    const external = (await ctx.db.query("tokenPrices").collect()).map((r) => {
      const updatedAt = Math.max(r.updatedAt, checkedAt);
      return { symbol: r.symbol, priceUsd: r.priceUsd, confidence: r.confidence ?? 1, source: "defillama" as const, status: classifyPriceStatus(now - updatedAt), updatedAt };
    });
    const prices = mergePriceRows([...protocol, ...nativeRows], [...constituentRows, ...external]);
    // Freshness is the protocol's: the external rows refresh on their own 10-minute cron and carry their own status.
    const updatedAt = protocol.length > 0 ? Math.min(...protocol.map((p) => p.updatedAt)) : null;
    return { prices, status: { updatedAt, staleAfterMs: STALE_AFTER_MS, invalidAfterMs: INVALID_AFTER_MS, count: prices.length } };
}

export const getPriceStatus = query({
  args: {},
  handler: async (ctx) => {
    const rows = checkedRows(await ctx.db.query("hubAssets").collect(), await ctx.db.query("chainGas").collect());
    return { updatedAt: rows.length > 0 ? Math.max(...rows.map((r) => r.updatedAt)) : null, staleAfterMs: STALE_AFTER_MS, count: rows.length };
  },
});
