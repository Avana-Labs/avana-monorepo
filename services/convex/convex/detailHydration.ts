// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// One query per detail page, batching the cards the page renders from the same scope rows. Hero series, quick
// stats are separate queries because the app preloads them for other components.

import { v } from "convex/values";
import { query } from "./_generated/server";
import { readAddresses, readAllocationForAsset, readContent, readInterestRateModel, readLiquidationRisk, readPoolBorrowables, readRisk, readRiskParameters, readRiskScored, readSiloedMarket } from "./details.ts";
import { readMarketSnapshot, readRecentTransactions, readSupplyBorrow } from "./markets.ts";
import { loadDetailWorld } from "./detailWorld.ts";
import { readPoolBands } from "./lib/poolBands.ts";
import { type PoolKeyStats, readPoolKeyStats } from "./lib/poolKeyStats.ts";
import { readRiskModuleFactors, withRiskModule } from "./lib/riskModule.ts";

const args = { slug: v.string() };

/** `/earn/assets/[slug]`: one Hub asset. */
export const getLendDetail = query({
  args,
  handler: async (ctx, { slug }) => {
    const w = await loadDetailWorld(ctx, "lend", slug);
    return {
      snapshot: await readMarketSnapshot(ctx, w, "lend", slug),
      transactions: await readRecentTransactions(ctx, w, "lend", slug),
      risk: withRiskModule(readRisk(w, "lend", slug), await readRiskModuleFactors(ctx, w, "lend", slug)),
      content: await readContent(ctx, w, "lend", slug),
      riskParameters: readRiskParameters(w, "lend", slug),
      interestRateModel: readInterestRateModel(w, "lend", slug),
      siloedMarket: readSiloedMarket(w, "lend", slug),
      contractAddresses: (await readAddresses(ctx, w, "lend", slug)).map(({ slug: marketSlug, ...r }) => ({ marketSlug, ...r })),
      supplyBorrow: await readSupplyBorrow(ctx, w, "lend", slug),
    };
  },
});

/** `/borrow/collateral/[slug]`: one collateral market. */
export const getBorrowPoolDetail = query({
  args,
  handler: async (ctx, { slug }) => {
    const w = await loadDetailWorld(ctx, "pool", slug);
    // The same row loadDetailWorld opened: the oldest of a slug two chains share.
    const market = await ctx.db.query("markets").withIndex("by_slug", (q) => q.eq("slug", slug)).first();
    const pairStats = w.markets[0] ? await readPoolKeyStats(ctx, w, w.markets[0]) : null;
    // The grid is the pair's; the Risk Module's depth row reads the opened pool's own debt against its own liquidity.
    const { poolBorrowedUsd, ...keyStats } = pairStats ?? { poolBorrowedUsd: 0 };
    return {
      snapshot: await readMarketSnapshot(ctx, w, "pool", slug),
      /** The pool's current price and tick, and per band market its pledged positions, TVL and range (lib/poolBands.ts). */
      bands: market ? await readPoolBands(ctx, market) : null,
      /** The Key Statistics grid over the pair's band markets: pool TVL, 24 h fee APR, pledged, borrowed, cap used (lib/poolKeyStats.ts). */
      keyStats: pairStats ? (keyStats as PoolKeyStats) : null,
      transactions: await readRecentTransactions(ctx, w, "pool", slug),
      risk: withRiskModule(await readRiskScored(ctx, w, "pool", slug), await readRiskModuleFactors(ctx, w, "pool", slug, pairStats ? { poolTvlUsd: pairStats.poolTvlUsd, borrowedUsd: poolBorrowedUsd } : null)),
      content: await readContent(ctx, w, "pool", slug),
      riskParameters: readRiskParameters(w, "pool", slug),
      poolBorrowables: readPoolBorrowables(w, slug),
      liquidationRisk: await readLiquidationRisk(ctx, w, slug),
      siloedMarket: readSiloedMarket(w, "pool", slug),
      contractAddresses: (await readAddresses(ctx, w, "pool", slug)).map(({ slug: poolSlug, ...r }) => ({ poolSlug, ...r })),
    };
  },
});

/** `/borrow/assets/[slug]`: one CDP Spoke's debt reserve, with its Hub asset as context. */
export const getBorrowAssetDetail = query({
  args,
  handler: async (ctx, { slug }) => {
    const w = await loadDetailWorld(ctx, "asset", slug);
    const allocation = readAllocationForAsset(w, slug);
    return {
      snapshot: await readMarketSnapshot(ctx, w, "asset", slug),
      supplyBorrow: await readSupplyBorrow(ctx, w, "asset", slug),
      transactions: await readRecentTransactions(ctx, w, "asset", slug),
      allocation,
      allocationRiskParameters: allocation.map((a) => readRiskParameters(w, "pool", a.poolSlug)).filter((p) => p !== null),
      risk: withRiskModule(readRisk(w, "asset", slug), await readRiskModuleFactors(ctx, w, "asset", slug)),
      content: await readContent(ctx, w, "asset", slug),
      riskParameters: readRiskParameters(w, "asset", slug),
      interestRateModel: readInterestRateModel(w, "asset", slug),
      siloedMarket: readSiloedMarket(w, "asset", slug),
      contractAddresses: (await readAddresses(ctx, w, "asset", slug)).map(({ slug: assetSlug, ...r }) => ({ assetSlug, ...r })),
    };
  },
});

