// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The "Risk Module" rows of a detail page's risk card: the checks Avana's contracts and Aave V4 make on a market, each
// with a Low / Moderate / High tag from the thresholds below and its current value. Only the collateral risk premium
// changes the borrow rate (Aave V4 `collateralRisk`: drawnRate × (1 + premium)); every other row is a check, never a
// share of the premium.
//
// Sources, one per row:
// - collateralRiskPremium: the vault-token reserve's Aave V4 `collateralRisk` (`markets.collateralRiskBps`); on a Borrow
//   asset page, the range over the markets that can borrow the asset. Tags follow the card's premium buckets.
// - oraclePrice: `markets.priceAvailable`, false when `LPOracle.latestAnswer` reverted (an Aave price above its CAPO
//   bound, `PriceAboveBound`, or a price Aave refuses): the Spoke cannot price the collateral.
// - poolVsOracle: the pool's last swap price (`series`, pool scope) against LPOracle's fair price of the two tokens from
//   their Aave V4 prices (`markets.tokenPricesUsd8`, else the Hub price of each token). LPOracle values the vault token
//   at the fair price, so a gap is what an arbitrage must close before the pool matches the oracle.
// - bandPosition: the pool tick against the market band [bandLower, bandUpper) from `RiskModule.getMarket`. The value is
//   the smallest price move that leaves the band. Outside it, LPOracle clamps the price to the band edge and
//   `RiskModule.isEligible` refuses positions around the current price. A Full range market never leaves its band.
// - liquidationDepth: the venue pool's TVL over the debt its band markets back (lib/poolKeyStats.ts). Liquidations pay
//   out in pool tokens that keepers sell into the pool, so a thin pool means more slippage.
// - debtLiquidity: the borrowable Hub asset's utilization (`hubAssets.utilizationBps`), tagged against its own rate
//   curve kink (`rateCurve.optimalUsageBps`).
// - capacityUsed: collateral added over the Spoke's add cap (pool), owed over the draw cap (Borrow asset) or supplied
//   over the Lend Spokes' add caps (Lend), from `hubAssetSpokes`.
// - keeperCoverage: active keepers of the market's RiskModule, replayed from its retained `KeeperAdded` / `KeeperRemoved`
//   logs. `RiskModule.checkBorrow` reverts `NoActiveKeeper` with none. Measured only while the RiskModule's
//   `SpokeRegistered` log is still retained (the 30-day log window covers its whole keeper history); else null.
// - reportedDeficit: the deficit Spokes reported to the Hub over what they owe (`hubAssetSpokes.deficit`, `owed`).
//
// Umbrella coverage of that deficit is not measured: Convex stores no Umbrella reserve.

import { type HubAssetRow, type HubAssetSpokeRow, type MarketRow, MAX_SPOKE_CAP, bpsToPct, usd } from "@avana/services-common/views";
import type { QueryCtx } from "../_generated/server";
import { type HubAssetDoc, type MarketDoc, type SpokeReserveDoc, type World, bySlug, sliceOf } from "../model.ts";
import { compactUsd, pct, poolSeriesKey } from "./format.ts";
import { hubAssetKey, headlineReserve } from "./pages.ts";
import { latestPrice } from "./poolBands.ts";
import type { PageScope, RiskAssessment } from "./uiTypes.ts";

export type FactorLevel = "low" | "moderate" | "high";

export type RiskModuleFactorId =
  | "collateralRiskPremium"
  | "oraclePrice"
  | "poolVsOracle"
  | "bandPosition"
  | "liquidationDepth"
  | "debtLiquidity"
  | "capacityUsed"
  | "keeperCoverage"
  | "reportedDeficit";

export interface RiskModuleFactor {
  readonly id: RiskModuleFactorId;
  /** English copy key the app translates. */
  readonly label: string;
  /** Null when the input is not measured. */
  readonly level: FactorLevel | null;
  /** Formatted value; null when not measured. */
  readonly value: string | null;
  /** The value is a copy key ("Live", "No cap", "Full range") the app translates. */
  readonly translateValue?: boolean;
  /** Plain-words tooltip, an English copy key. */
  readonly description: string;
  /** True only for the collateral risk premium: the one row that changes the borrow rate. */
  readonly ratesBorrow?: boolean;
}

/**
 * Tag thresholds, one entry per row. A value at or past `moderate` is Moderate, at or past `high` is High. Ratios run
 * the other way where "more is safer" (depth, band headroom, keepers).
 */
export const THRESHOLDS = {
  /** Premium in bps: the card's buckets (riskViews `level`), "elevated" folded into Moderate. */
  collateralRiskPremium: { moderate: 200, high: 1_000 },
  /** |pool ÷ fair − 1| in percent. */
  poolVsOracle: { moderate: 1, high: 3 },
  /** Smallest price move to a band edge, percent: below these it is Moderate / High. */
  bandPosition: { moderate: 10, high: 3 },
  /** Pool TVL ÷ debt: below these it is Moderate / High. */
  liquidationDepth: { moderate: 10, high: 3 },
  /** Utilization percent: Moderate past the curve kink (or this when there is no curve), High past `high`. */
  debtLiquidity: { moderate: 80, high: 95 },
  /** Cap used percent. */
  capacityUsed: { moderate: 80, high: 95 },
  /** Active keepers: below these it is Moderate / High (0 blocks every borrow). */
  keeperCoverage: { moderate: 2, high: 1 },
  /** Deficit over owed, percent: any deficit is Moderate. */
  reportedDeficit: { moderate: 0, high: 1 },
} as const;

const up = (v: number, t: { moderate: number; high: number }): FactorLevel => (v >= t.high ? "high" : v >= t.moderate ? "moderate" : "low");
const down = (v: number, t: { moderate: number; high: number }): FactorLevel => (v < t.high ? "high" : v < t.moderate ? "moderate" : "low");

const DESCRIPTIONS: Readonly<Record<RiskModuleFactorId, string>> = {
  collateralRiskPremium: "Aave V4 collateral risk for this collateral. Borrowers pay the base rate times one plus this premium. It is the only row here that changes the borrow rate.",
  oraclePrice: "Whether the Avana LP oracle can price the collateral now. It cannot when Aave refuses a token price or a price is above its cap; borrowing and liquidations then wait for a price.",
  poolVsOracle: "Gap between the pool's last trade price and the fair price the LP oracle takes from Aave's token prices. The oracle uses the fair price, so a large gap means the pool is out of line with the market.",
  bandPosition: "How far the pool price can move before it leaves this market's band. Outside the band, the oracle clamps the price to the band edge and new positions around the current price no longer fit the market.",
  liquidationDepth: "Pool liquidity compared with the debt its markets back. Liquidations pay out in pool tokens that keepers sell into the pool, so a thin pool means more slippage.",
  debtLiquidity: "Share of the borrowable asset's Hub liquidity already lent out. Past the rate curve's kink, rates rise fast and less is left to borrow or withdraw.",
  capacityUsed: "How much of the cap Aave V4 set for this Spoke is already used. At the cap, new deposits or borrows stop.",
  keeperCoverage: "Active keepers registered on Avana's risk module. Keepers run liquidations; with none, the risk module blocks every new borrow.",
  reportedDeficit: "Debt that liquidations could not cover, reported by the Spokes to the Hub, as a share of what they owe.",
};

const factor = (id: RiskModuleFactorId, label: string, level: FactorLevel | null, value: string | null, extra: Partial<RiskModuleFactor> = {}): RiskModuleFactor => ({
  id,
  label,
  level,
  value,
  description: DESCRIPTIONS[id],
  ...extra,
});

const pctShort = (v: number) => pct(v, v >= 10 ? 1 : 2);

export function premiumFactor(range: { min: number; max: number }): RiskModuleFactor {
  const value = range.min === range.max ? `${pct(bpsToPct(range.min))} (${range.min} bps)` : `${pct(bpsToPct(range.min))}–${pct(bpsToPct(range.max))}`;
  return factor("collateralRiskPremium", "Collateral risk premium", up(range.max, THRESHOLDS.collateralRiskPremium), value, { ratesBorrow: true });
}

export function oraclePriceFactor(m: Pick<MarketRow, "priceAvailable">): RiskModuleFactor {
  return factor("oraclePrice", "Oracle price", m.priceAvailable ? "low" : "high", m.priceAvailable ? "Live" : "Unpriced", { translateValue: true });
}

/** Pool price over the oracle's fair price, minus 1, in percent; null without either. */
export function poolVsOracleGapPct(sqrtPriceX96: string | null, priceUsd: readonly [number, number] | null, decimals: readonly [number, number]): number | null {
  if (!sqrtPriceX96 || !priceUsd || !(priceUsd[0] > 0) || !(priceUsd[1] > 0)) return null;
  const s = Number(BigInt(sqrtPriceX96)) / 2 ** 96;
  if (!(s > 0) || !Number.isFinite(s)) return null;
  // Raw token1 units per raw token0 unit, from the pool and from the two USD prices.
  const pool = s * s;
  const fair = (priceUsd[0] / priceUsd[1]) * 10 ** (decimals[1] - decimals[0]);
  return (pool / fair - 1) * 100;
}

export function poolVsOracleFactor(gapPct: number | null): RiskModuleFactor {
  if (gapPct === null) return factor("poolVsOracle", "Pool vs oracle price", null, null);
  const abs = Math.abs(gapPct);
  return factor("poolVsOracle", "Pool vs oracle price", up(abs, THRESHOLDS.poolVsOracle), `${gapPct >= 0 ? "+" : "−"}${pctShort(abs)}`);
}

/** Smallest price move from `tick` to the band's edges, percent; negative when outside the band. */
export function bandHeadroomPct(tick: number, lower: number, upper: number): number {
  if (tick < lower || tick >= upper) return -1;
  const toLower = (1 - Math.pow(1.0001, lower - tick)) * 100;
  const toUpper = (Math.pow(1.0001, upper - tick) - 1) * 100;
  return Math.min(toLower, toUpper);
}

export function bandPositionFactor(m: Pick<MarketRow, "kind" | "bandLower" | "bandUpper">, tick: number | null): RiskModuleFactor {
  if (m.kind === "full-range") return factor("bandPosition", "Band position", "low", "Full range", { translateValue: true });
  if (tick === null) return factor("bandPosition", "Band position", null, null);
  const room = bandHeadroomPct(tick, m.bandLower, m.bandUpper);
  if (room < 0) return factor("bandPosition", "Band position", "high", "Out of band", { translateValue: true });
  return factor("bandPosition", "Band position", down(room, THRESHOLDS.bandPosition), `±${pctShort(room)}`);
}

export function liquidationDepthFactor(poolTvlUsd: number | null, debtUsd: number): RiskModuleFactor {
  if (poolTvlUsd === null) return factor("liquidationDepth", "Liquidation depth", null, null);
  if (!(debtUsd > 0)) return factor("liquidationDepth", "Liquidation depth", "low", "No debt", { translateValue: true });
  const ratio = poolTvlUsd / debtUsd;
  return factor("liquidationDepth", "Liquidation depth", down(ratio, THRESHOLDS.liquidationDepth), `${ratio >= 100 ? Math.round(ratio) : ratio.toFixed(1)}× (${compactUsd(poolTvlUsd)})`);
}

export function debtLiquidityFactor(a: Pick<HubAssetRow, "utilizationBps" | "rateCurve"> | undefined): RiskModuleFactor {
  if (!a) return factor("debtLiquidity", "Debt reserve utilization", null, null);
  const u = bpsToPct(a.utilizationBps);
  const kink = a.rateCurve ? bpsToPct(a.rateCurve.optimalUsageBps) : THRESHOLDS.debtLiquidity.moderate;
  return factor("debtLiquidity", "Debt reserve utilization", up(u, { moderate: kink, high: Math.max(kink, THRESHOLDS.debtLiquidity.high) }), pctShort(u));
}

/** Used over cap, percent; null when not measurable, "uncapped" at the Spoke maximum. */
export function capacityFactor(usedPct: number | null | "uncapped"): RiskModuleFactor {
  if (usedPct === "uncapped") return factor("capacityUsed", "Capacity used", "low", "No cap", { translateValue: true });
  if (usedPct === null) return factor("capacityUsed", "Capacity used", null, null);
  return factor("capacityUsed", "Capacity used", up(usedPct, THRESHOLDS.capacityUsed), pctShort(usedPct));
}

export function keeperFactor(active: number | null): RiskModuleFactor {
  if (active === null) return factor("keeperCoverage", "Keeper coverage", null, null);
  return factor("keeperCoverage", "Keeper coverage", down(active, THRESHOLDS.keeperCoverage), String(active));
}

export function deficitFactor(deficitUsd: number, owedUsd: number): RiskModuleFactor {
  if (!(deficitUsd > 0)) return factor("reportedDeficit", "Reported deficit", "low", "None", { translateValue: true });
  const share = owedUsd > 0 ? (deficitUsd / owedUsd) * 100 : 100;
  const level: FactorLevel = share >= THRESHOLDS.reportedDeficit.high ? "high" : "moderate";
  return factor("reportedDeficit", "Reported deficit", level, `${compactUsd(deficitUsd)} (${pctShort(share)})`);
}

/** Used over cap of slices in whole-token caps, percent. */
function capUsedPct(slices: readonly Pick<HubAssetSpokeRow, "addCap" | "drawCap" | "added" | "owed" | "deficit">[], decimals: number, side: "add" | "draw"): number | null | "uncapped" {
  if (slices.length === 0) return null;
  const caps = slices.map((s) => BigInt(side === "add" ? s.addCap : s.drawCap));
  if (caps.some((c) => c === MAX_SPOKE_CAP)) return "uncapped";
  const cap = caps.reduce((a, c) => a + c, 0n) * 10n ** BigInt(decimals);
  if (cap === 0n) return null;
  const used = slices.reduce((a, s) => a + (side === "add" ? BigInt(s.added) : BigInt(s.owed) + BigInt(s.deficit)), 0n);
  return Number((used * 1_000_000n) / cap) / 10_000;
}

/** Deficit and owed of slices in USD at their Hub asset's price. */
function deficitOf(pairs: readonly { slice: Pick<HubAssetSpokeRow, "deficit" | "owed">; asset: Pick<HubAssetRow, "decimals" | "priceUsd8"> }[]) {
  let deficitUsd = 0;
  let owedUsd = 0;
  for (const { slice, asset } of pairs) {
    deficitUsd += usd(slice.deficit, asset.decimals, asset.priceUsd8);
    owedUsd += usd(slice.owed, asset.decimals, asset.priceUsd8);
  }
  return deficitFactor(deficitUsd, owedUsd);
}

/** Active keepers of a RiskModule from its retained logs; null when the window no longer covers its history. */
export function activeKeepers(registered: boolean, logs: readonly { kind: string; blockNumber: string; logIndex: number; args: { keeper?: string } }[]): number | null {
  if (!registered) return null;
  const ordered = [...logs].sort((a, b) => (a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : BigInt(a.blockNumber) < BigInt(b.blockNumber) ? -1 : 1));
  const state = new Map<string, boolean>();
  for (const l of ordered) if (l.args.keeper) state.set(l.args.keeper.toLowerCase(), l.kind === "RiskModule.KeeperAdded");
  return [...state.values()].filter(Boolean).length;
}

async function keepersOf(ctx: QueryCtx, chainId: number, riskModule: string): Promise<number | null> {
  const logs = (kind: string) => ctx.db.query("ingestedLogs").withIndex("by_contract_event", (q) => q.eq("chainId", chainId).eq("address", riskModule).eq("kind", kind));
  const registered = (await logs("RiskModule.SpokeRegistered").first()) !== null;
  if (!registered) return null;
  const [added, removed] = await Promise.all([logs("RiskModule.KeeperAdded").collect(), logs("RiskModule.KeeperRemoved").collect()]);
  return activeKeepers(true, [...added, ...removed] as never);
}

/** The fewest active keepers over the RiskModules of the given integrations; null when any is not measured. */
async function keepersFor(ctx: QueryCtx, chainId: number, integrationIds: readonly number[]): Promise<number | null> {
  if (integrationIds.length === 0) return null;
  const dep = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
  const modules = [...new Set(integrationIds.map((id) => dep?.integrations?.find((i) => i.integrationId === id)?.riskModule).filter((x): x is string => !!x))];
  if (modules.length === 0) return null;
  const counts = await Promise.all(modules.map((rm) => keepersOf(ctx, chainId, rm)));
  return counts.some((c) => c === null) ? null : Math.min(...(counts as number[]));
}

/** Pool scope inputs the hydration query already computed (lib/poolKeyStats.ts). */
export interface PoolDepthInputs {
  readonly poolTvlUsd: number | null;
  readonly borrowedUsd: number;
}

async function poolFactors(ctx: QueryCtx, w: World, m: MarketDoc, depth: PoolDepthInputs | null): Promise<RiskModuleFactor[]> {
  const recent = await ctx.db
    .query("series")
    .withIndex("by_scope", (q) => q.eq("scopeKind", "pool").eq("scopeKey", poolSeriesKey(m)).eq("resolution", "hour"))
    .order("desc")
    .take(48);
  const price = latestPrice(recent);
  const decimals: [number, number] = [m.tokenDecimals[0] ?? 18, m.tokenDecimals[1] ?? 18];
  const lp = m.tokenPricesUsd8?.map((p) => Number(BigInt(p)) / 1e8) as [number, number] | undefined;
  const hubPrice = (i: number) => {
    const a = w.hubAssets.find((x) => x.chainId === m.chainId && x.underlying.toLowerCase() === m.tokens[i]!.toLowerCase());
    return a ? Number(BigInt(a.priceUsd8)) / 1e8 : 0;
  };
  const fair: [number, number] | null = lp && lp[0] > 0 && lp[1] > 0 ? lp : [hubPrice(0), hubPrice(1)];
  const head = headlineReserve(w.reserves.filter((r) => r.chainId === m.chainId), m.spoke);
  const debtAsset = head ? w.assetsByKey.get(hubAssetKey(head)) : undefined;
  const vaultKey = hubAssetKey({ chainId: m.chainId, hub: m.hub, assetId: m.hubAssetId });
  const vaultSlice = w.slices.find((s) => hubAssetKey(s) === vaultKey && s.spoke === m.spoke);
  const vaultDecimals = w.assetsByKey.get(vaultKey)?.decimals ?? m.vaultDecimals;
  const debtPairs = w.reserves
    .filter((r) => r.chainId === m.chainId && r.spoke === m.spoke && r.borrowable)
    .flatMap((r) => {
      const asset = w.assetsByKey.get(hubAssetKey(r));
      const slice = sliceOf(w, r);
      return asset && slice ? [{ asset, slice }] : [];
    });
  return [
    premiumFactor({ min: m.collateralRiskBps, max: m.collateralRiskBps }),
    oraclePriceFactor(m),
    poolVsOracleFactor(poolVsOracleGapPct(price.sqrtPriceX96, fair, decimals)),
    bandPositionFactor(m, price.tick),
    liquidationDepthFactor(depth?.poolTvlUsd ?? null, depth?.borrowedUsd ?? 0),
    debtLiquidityFactor(debtAsset),
    capacityFactor(vaultSlice ? capUsedPct([vaultSlice], vaultDecimals, "add") : null),
    keeperFactor(await keepersFor(ctx, m.chainId, [m.integrationId])),
    deficitOf(debtPairs),
  ];
}

async function assetFactors(ctx: QueryCtx, w: World, r: SpokeReserveDoc): Promise<RiskModuleFactor[]> {
  const asset = w.assetsByKey.get(hubAssetKey(r));
  const slice = sliceOf(w, r);
  const markets = w.markets.filter((m) => m.chainId === r.chainId && m.spoke === r.spoke);
  const bps = markets.map((m) => m.collateralRiskBps);
  return [
    ...(bps.length > 0 ? [premiumFactor({ min: Math.min(...bps), max: Math.max(...bps) })] : []),
    debtLiquidityFactor(asset),
    capacityFactor(slice && asset ? capUsedPct([slice], asset.decimals, "draw") : null),
    keeperFactor(await keepersFor(ctx, r.chainId, [...new Set(markets.map((m) => m.integrationId))])),
    ...(slice && asset ? [deficitOf([{ slice, asset }])] : [deficitFactor(0, 0)]),
  ];
}

function lendFactors(w: World, a: HubAssetDoc): RiskModuleFactor[] {
  const slices = w.slices.filter((s) => s.chainId === a.chainId && s.hub === a.hub && s.assetId === a.assetId);
  const lends = slices.filter((s) => s.kind === "lend");
  const asset = w.assetsByKey.get(hubAssetKey(a));
  return [
    debtLiquidityFactor(asset),
    capacityFactor(asset ? capUsedPct(lends, asset.decimals, "add") : null),
    ...(asset ? [deficitOf(slices.map((slice) => ({ slice, asset })))] : []),
  ];
}

/** The Risk Module rows of one page. */
export async function readRiskModuleFactors(ctx: QueryCtx, w: World, scope: PageScope, slug: string, depth: PoolDepthInputs | null = null): Promise<RiskModuleFactor[]> {
  const row = bySlug(w, scope, slug);
  if (!row) return [];
  if (scope === "pool") return poolFactors(ctx, w, row as MarketDoc, depth);
  if (scope === "asset") return assetFactors(ctx, w, row as SpokeReserveDoc);
  return lendFactors(w, row as HubAssetDoc);
}

/** A risk card with its Risk Module rows. Without a card, the rows get a neutral one (no premium, no listed text). */
export function withRiskModule(card: RiskAssessment | null, factors: readonly RiskModuleFactor[]): RiskAssessment | null {
  if (card) return { ...card, factors };
  if (factors.length === 0) return null;
  return { premiumBps: 0, level: "low", score: 0, headline: "", summary: "", breakdown: [], metrics: [], factors };
}
