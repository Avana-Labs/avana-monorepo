// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Per market sums over its `positions` (`marketRiskTotals`): the risk score's debt below a health factor of 1.10
// (riskScore.ts `atRiskDebtShare`) and the liquidation card's accounts and collateral below it (riskViews.ts `atRisk`),
// so neither reads every position of a market. The import moves the sums with each position it writes
// (`movePositionTotals`). Whether a position is at risk depends on the market's collateral factor: sums computed with
// another factor than the market's are out of date, and `rebuildStep` (riskScores.rebuildTotals) recomputes them a page
// at a time while the import keeps moving the part already read.

import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { atRiskDebtShare } from "./riskScore.ts";
import { type AtRisk, atRisk } from "./riskViews.ts";

export type MarketKey = { readonly chainId: number; readonly integrationId: number; readonly marketId: string };
type PositionValues = Pick<Doc<"positions">, "collateralUsd8" | "debtUsd8">;

export interface RiskSums {
  readonly positions: number;
  readonly walletsAtRisk: number;
  readonly collateralAtRiskUsd8: string;
  readonly debtUsd8: string;
  readonly atRiskDebtUsd8: string;
}

export const NO_SUMS: RiskSums = { positions: 0, walletsAtRisk: 0, collateralAtRiskUsd8: "0", debtUsd8: "0", atRiskDebtUsd8: "0" };

/** Positions one rebuild step reads. */
export const REBUILD_BATCH = 500;
/** Positions a reader scores itself while a market's sums are out of date. */
export const FALLBACK_POSITIONS = 2_000;

/** Adds `sign` times one position, judged at `collateralFactorBps` by the same rules as the per-position readers. */
export function addPosition(s: RiskSums, p: PositionValues, collateralFactorBps: number, sign: 1 | -1): RiskSums {
  const risky = atRisk([p], collateralFactorBps).walletsAtRisk;
  const debt = BigInt(p.debtUsd8);
  const move = (x: string, d: bigint) => (BigInt(x) + BigInt(sign) * d).toString(10);
  return {
    positions: s.positions + sign,
    walletsAtRisk: s.walletsAtRisk + sign * risky,
    collateralAtRiskUsd8: move(s.collateralAtRiskUsd8, risky ? BigInt(p.collateralUsd8) : 0n),
    debtUsd8: move(s.debtUsd8, debt),
    atRiskDebtUsd8: move(s.atRiskDebtUsd8, atRiskDebtShare([p], collateralFactorBps) === 1 ? debt : 0n),
  };
}

const sumsOf = (row: RiskSums): RiskSums => ({
  positions: row.positions,
  walletsAtRisk: row.walletsAtRisk,
  collateralAtRiskUsd8: row.collateralAtRiskUsd8,
  debtUsd8: row.debtUsd8,
  atRiskDebtUsd8: row.atRiskDebtUsd8,
});

const totalsRow = (ctx: QueryCtx, m: MarketKey) =>
  ctx.db.query("marketRiskTotals").withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId)).unique();

const marketRow = (ctx: QueryCtx, m: MarketKey) =>
  ctx.db.query("markets").withIndex("by_key", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId)).unique();

export interface MarketRisk extends AtRisk {
  /** Share of the market's debt held by accounts below 1.10. */
  readonly atRiskDebtShare: number;
}

const riskOf = (s: RiskSums): MarketRisk => {
  const debt = BigInt(s.debtUsd8);
  return {
    atRiskDebtShare: debt > 0n ? Number((BigInt(s.atRiskDebtUsd8) * 10_000n) / debt) / 10_000 : 0,
    walletsAtRisk: s.walletsAtRisk,
    collateralAtRiskUsd: Number(BigInt(s.collateralAtRiskUsd8)) / 1e8,
  };
};

/**
 * A market's at-risk figures: from its sums when they are up to date (`stale` false), else from its first
 * `FALLBACK_POSITIONS` positions until the rebuild ends.
 */
export async function marketRisk(ctx: QueryCtx, m: MarketKey & { readonly collateralFactorBps: number }): Promise<MarketRisk & { readonly stale: boolean }> {
  const row = await totalsRow(ctx, m);
  if (row && row.collateralFactorBps === m.collateralFactorBps) return { ...riskOf(row), stale: false };
  const positions = await ctx.db
    .query("positions")
    .withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
    .take(FALLBACK_POSITIONS);
  return { ...atRisk(positions, m.collateralFactorBps), atRiskDebtShare: atRiskDebtShare(positions, m.collateralFactorBps), stale: true };
}

/** Starts recomputing a market's sums at `collateralFactorBps`, unless that is already under way. */
export async function startRebuild(ctx: MutationCtx, m: MarketKey, collateralFactorBps: number, row: Doc<"marketRiskTotals"> | null): Promise<void> {
  if (row?.rebuild?.collateralFactorBps === collateralFactorBps) return;
  const rebuild = { collateralFactorBps, through: -1, ...NO_SUMS };
  if (row) await ctx.db.patch(row._id, { rebuild, updatedAt: Date.now() });
  else await ctx.db.insert("marketRiskTotals", { chainId: m.chainId, integrationId: m.integrationId, marketId: m.marketId, ...NO_SUMS, rebuild, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.riskScores.rebuildTotals, { chainId: m.chainId, integrationId: m.integrationId, marketId: m.marketId });
}

/** Moves one market's sums by `sign` times a position created at `createdAt`: the up-to-date sums, or a rebuild's read part. */
async function moveMarket(ctx: MutationCtx, m: MarketKey, p: PositionValues, createdAt: number, sign: 1 | -1): Promise<void> {
  const market = await marketRow(ctx, m);
  if (!market) return;
  const cf = market.collateralFactorBps;
  const row = await totalsRow(ctx, m);
  if (row && row.collateralFactorBps === cf) {
    await ctx.db.patch(row._id, { ...addPosition(sumsOf(row), p, cf, sign), updatedAt: Date.now() });
    return;
  }
  // Out of date or never computed: the rebuild reads the position as it stands when it gets to it, so only a position
  // it has read already moves its sums.
  if (row?.rebuild?.collateralFactorBps === cf) {
    if (createdAt <= row.rebuild.through) await ctx.db.patch(row._id, { rebuild: { ...row.rebuild, ...addPosition(row.rebuild, p, cf, sign) }, updatedAt: Date.now() });
    return;
  }
  await startRebuild(ctx, m, cf, row);
}

/** Moves the sums for a position row going from `before` (null: a new row) to `after`; `createdAt` is the row's creation time. */
export async function movePositionTotals(ctx: MutationCtx, before: (MarketKey & PositionValues) | null, after: MarketKey & PositionValues, createdAt: number): Promise<void> {
  if (before) await moveMarket(ctx, before, before, createdAt, -1);
  await moveMarket(ctx, after, after, createdAt, 1);
}

/**
 * One step of a market's rebuild: reads the next `REBUILD_BATCH` positions by creation time into the rebuild's sums;
 * the last step makes them the market's sums. A factor changed meanwhile starts over. True when no step is left.
 */
export async function rebuildStep(ctx: MutationCtx, m: MarketKey): Promise<boolean> {
  const [market, row] = await Promise.all([marketRow(ctx, m), totalsRow(ctx, m)]);
  if (!market || !row?.rebuild) return true;
  const cf = market.collateralFactorBps;
  if (row.rebuild.collateralFactorBps !== cf) {
    if (row.collateralFactorBps === cf) {
      await ctx.db.patch(row._id, { rebuild: undefined, updatedAt: Date.now() });
      return true;
    }
    await startRebuild(ctx, m, cf, row);
    return true;
  }
  const { through, collateralFactorBps: _cf, ...start } = row.rebuild;
  const page = await ctx.db
    .query("positions")
    .withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId).gt("_creationTime", through))
    .take(REBUILD_BATCH);
  const sums = page.reduce<RiskSums>((s, p) => addPosition(s, p, cf, 1), start);
  if (page.length < REBUILD_BATCH) {
    await ctx.db.patch(row._id, { ...sums, collateralFactorBps: cf, rebuild: undefined, updatedAt: Date.now() });
    return true;
  }
  await ctx.db.patch(row._id, { rebuild: { collateralFactorBps: cf, through: page.at(-1)!._creationTime, ...sums }, updatedAt: Date.now() });
  return false;
}

/** Starts the rebuild of a market whose sums are missing or out of date; true when they are up to date. */
export async function ensureTotals(ctx: MutationCtx, m: MarketKey & { readonly collateralFactorBps: number }): Promise<boolean> {
  const row = await totalsRow(ctx, m);
  if (row && row.collateralFactorBps === m.collateralFactorBps) return true;
  await startRebuild(ctx, m, m.collateralFactorBps, row);
  return false;
}
