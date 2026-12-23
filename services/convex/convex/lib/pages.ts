// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Builds each screen's numbers from the scope rows. The Lend row and the Hub block of a Borrow asset row read the
// same Hub asset row; a Borrow asset row adds only its own Spoke slice; a pool row reads its market and the debt
// the market backs. "Borrowed" is owed (drawn + premium) everywhere and "available" is the Hub's liquidity bounded
// by the Spoke's cap room, never supplied − borrowed. Every USD figure of an asset uses its Lend Spoke's price. A
// Lend or Borrow asset row names its Hub, so the same token on two Hubs gives two rows.

import {
  type HubAssetRow,
  type HubAssetSpokeRow,
  type MarketReserveDebtRow,
  type MarketRow,
  type SpokeReserveRow,
  bpsToPct,
  capRoom,
  marketBorrowRateRay,
  rayToAprPct,
  rayToApyPct,
  spokeHeadroom,
  supplyRateRay,
  tokens,
  usd,
} from "@avana/services-common/views";
import { chainMarketKey } from "./format.ts";
import type { MarketSnapshotRow, PageContent, PoolBorrowable, AllocationRow, InterestRateModel, Visual } from "./uiTypes.ts";

export type WithSlug<T> = T & { readonly slug: string };

/** `chainId:hub:assetId`, the key a Hub asset is joined by. */
export const hubAssetKey = (r: { chainId: number; hub: string; assetId: string }) => `${r.chainId}:${r.hub}:${r.assetId}`;

const identity = (content: PageContent | null, fallback: { name: string; symbol: string }) => ({
  name: content?.name ?? fallback.name,
  symbol: content?.symbol ?? fallback.symbol,
  ...(content?.category ? { category: content.category } : {}),
  ...(content?.venueLabel ? { venueLabel: content.venueLabel } : {}),
  ...(content?.description ? { description: content.description } : {}),
  ...(content?.iconUrl ? { iconUrl: content.iconUrl } : {}),
  ...(content?.visuals ? { visuals: content.visuals } : {}),
  ...(content?.resources ? { resources: content.resources } : {}),
});

const units = (x: string | undefined) => BigInt(x ?? "0");

/**
 * One Spoke's draw cap of a Hub asset, in the asset's units: what its users owe plus what it can still draw,
 * `owed + min(cap room, Hub liquidity)` (Aave V4's per-Spoke draw cap as the Spoke can use it now). The Hub's
 * liquidity is shared by every Spoke, so these do not add up to the Hub's supply. Reads a slice row or a stored
 * slice bucket (`owed`, `deficit`, `drawCap`) beside the Hub's `liquidity` at the same time.
 */
export function drawCapUnits(slice: { readonly owed?: string; readonly deficit?: string; readonly drawCap?: string }, liquidity: string | undefined, decimals: number): bigint {
  const owed = units(slice.owed);
  // A bucket stored before the series carried `drawCap` has no cap: it reads as uncapped (the Hub's liquidity).
  const room = slice.drawCap === undefined ? null : capRoom({ owed: slice.owed ?? "0", deficit: slice.deficit ?? "0", drawCap: slice.drawCap }, decimals);
  const hub = units(liquidity);
  return owed + (room === null ? hub : room < hub ? room : hub);
}

/** A Spoke's utilization of its draw cap, percent: owed ÷ draw cap (0 for no cap, never past 100). */
export const drawCapUtilizationPct = (owedUsd: number, drawCapUsd: number) => (drawCapUsd > 0 ? Math.min(100, (owedUsd / drawCapUsd) * 100) : 0);

/** The asset's price as the pages read it: unavailable, at its first failure time, while its oracle read keeps failing. */
function servedPrice(asset: HubAssetRow & { readonly priceStaleSince?: number }, price: string) {
  if (asset.priceStaleSince != null) {
    return { assetPriceUsd: 0, priceUpdatedAt: asset.priceStaleSince, priceUnavailable: true as const };
  }
  return { assetPriceUsd: Number(BigInt(price)) / 1e8, priceUpdatedAt: asset.timestamp * 1000 };
}

/**
 * The part of a Hub asset's supply APY that borrowers' risk premiums pay: the supply APY (drawn plus premium shares,
 * the stored `supplyRateRay`) minus the supply APY on the drawn part alone, as the Sandbox ledger defines it. 0 with
 * no premium shares.
 */
export function riskPremiumApyPct(asset: Pick<HubAssetRow, "drawnRateRay" | "drawn" | "added" | "liquidityFeeBps" | "supplyRateRay">): number {
  const withoutPremium = supplyRateRay(BigInt(asset.drawnRateRay), BigInt(asset.drawn), BigInt(asset.added), asset.liquidityFeeBps);
  return Math.max(0, rayToApyPct(asset.supplyRateRay) - rayToApyPct(withoutPremium));
}

/** Lend list row and Lend page header: one Hub asset. */
export function lendSnapshot(asset: WithSlug<HubAssetRow>, content: PageContent | null, symbol: string, hubLabel?: string): MarketSnapshotRow {
  const price = asset.priceUsd8;
  const suppliedUsd = usd(asset.added, asset.decimals, price);
  return {
    slug: asset.slug,
    scope: "lend",
    chainId: asset.chainId,
    ...identity(content, { name: symbol, symbol }),
    hubId: asset.hub,
    // A price whose oracle read keeps failing is the last good one, kept for the totals; the pages read the asset's
    // price as unavailable (F-052: partial pricing, Josue's call).
    ...servedPrice(asset, price),
    ...(hubLabel ? { hubLabel } : {}),
    reserveFactorPct: bpsToPct(asset.liquidityFeeBps),
    suppliedUsd,
    borrowedUsd: usd(asset.owed, asset.decimals, price),
    availableUsd: usd(asset.liquidity, asset.decimals, price),
    utilizationPct: bpsToPct(asset.utilizationBps),
    supplyApyPct: rayToApyPct(asset.supplyRateRay),
    riskPremiumApyPct: riskPremiumApyPct(asset),
    borrowAprPct: rayToAprPct(asset.drawnRateRay),
    tvlUsd: suppliedUsd,
    volumeUsd: 0,
    feesUsd: 0,
  };
}

/**
 * Borrow list row and Borrow asset page header: one CDP Spoke's debt reserve. Supplied, utilization and rates are
 * the Hub's (the same row the Lend page reads); borrowed is this Spoke's owed amount; available is this Spoke's
 * headroom `min(cap room, Hub liquidity)`.
 */
export function assetSnapshot(
  reserve: WithSlug<SpokeReserveRow>,
  slice: HubAssetSpokeRow,
  asset: HubAssetRow,
  content: PageContent | null,
  symbol: string,
  hubLabel?: string,
): MarketSnapshotRow {
  const price = asset.priceUsd8;
  // One Spoke's figures, not the Hub's (Josue, 22 Dec: a Spoke page showed the Hub's $20M and 44% as its own). Its
  // draw cap is what it owes the Hub plus what it can still draw (cap room, never past the Hub's idle liquidity,
  // which every Spoke shares); its utilization is its owed share of that cap.
  const owedUsd = usd(slice.owed, asset.decimals, price);
  const headroomUsd = usd(spokeHeadroom(slice, asset), asset.decimals, price);
  const drawCapUsd = owedUsd + headroomUsd;
  return {
    slug: reserve.slug,
    scope: "asset",
    chainId: reserve.chainId,
    ...identity(content, { name: symbol, symbol }),
    // The Spoke's address, the key pool rows carry too, so the app can join a market to its debt reserves.
    spokeId: reserve.spoke,
    hubId: asset.hub,
    hubAssetKey: hubAssetKey(asset),
    hubLiquidityUsd: usd(asset.liquidity, asset.decimals, price),
    // A price whose oracle read keeps failing is the last good one, kept for the totals; the pages read the asset's
    // price as unavailable (F-052: partial pricing, Josue's call).
    ...servedPrice(asset, price),
    ...(hubLabel ? { hubLabel } : {}),
    reserveFactorPct: bpsToPct(asset.liquidityFeeBps),
    suppliedUsd: drawCapUsd,
    borrowedUsd: owedUsd,
    availableUsd: headroomUsd,
    utilizationPct: drawCapUtilizationPct(owedUsd, drawCapUsd),
    supplyApyPct: rayToApyPct(asset.supplyRateRay),
    borrowAprPct: rayToAprPct(asset.drawnRateRay),
    // A Spoke holds no deposits of its own: its TVL is what it drew, so the Spokes never count the Hub's money twice.
    tvlUsd: owedUsd,
    volumeUsd: 0,
    feesUsd: 0,
  };
}

/** USD value of the debt a market backs, each reserve at its Hub asset's Lend Spoke price. */
export function marketDebtUsd(debts: readonly MarketReserveDebtRow[], reserves: readonly SpokeReserveRow[], assets: ReadonlyMap<string, HubAssetRow>): number {
  let total = 0;
  for (const d of debts) {
    const r = reserves.find((x) => x.spoke === d.spoke && x.reserveId === d.reserveId);
    const a = r ? assets.get(hubAssetKey(r)) : undefined;
    if (a) total += usd(d.debt, a.decimals, a.priceUsd8);
  }
  return total;
}

/** The reserve a market's headline borrow rate is quoted on: the Spoke's first borrowable debt reserve. */
export function headlineReserve(reserves: readonly SpokeReserveRow[], spoke: string): SpokeReserveRow | undefined {
  return reserves.filter((r) => r.spoke === spoke && r.borrowable).sort((a, b) => Number(BigInt(a.reserveId) - BigInt(b.reserveId)))[0];
}

/**
 * Borrow list collateral row and pool page header: one market. Supplied is collateral value; borrowed is the debt
 * the market backs; available is the market's cap headroom; utilization is the loan-to-value of the market; the
 * borrow APR is this market's rate `drawnRate × (1 + collateralRisk)` on the Spoke's first debt reserve.
 */
export function poolSnapshot(
  market: WithSlug<MarketRow>,
  debts: readonly MarketReserveDebtRow[],
  reserves: readonly WithSlug<SpokeReserveRow>[],
  assets: ReadonlyMap<string, HubAssetRow>,
  pool24h: { volumeUsd: number; feesUsd: number; lpFeeAprPct?: number },
  content: PageContent | null,
  hubLabel?: string,
  tokenVisuals?: readonly Visual[],
  slices: readonly HubAssetSpokeRow[] = [],
): MarketSnapshotRow {
  const collateralUsd = Number(BigInt(market.suppliedUsd8)) / 1e8;
  const debtUsd = marketDebtUsd(debts, reserves, assets);
  const head = headlineReserve(reserves, market.spoke);
  const headAsset = head ? assets.get(hubAssetKey(head)) : undefined;
  return {
    slug: market.slug,
    scope: "pool",
    chainId: market.chainId,
    ...identity(content, { name: market.name, symbol: market.symbol }),
    // The pair's icons from its tokens' listing entries when the market's own entry gives none.
    ...(!content?.visuals && tokenVisuals ? { visuals: tokenVisuals } : {}),
    spokeId: market.spoke,
    hubId: market.hub,
    ...(hubLabel ? { hubLabel } : {}),
    feeTier: market.kind === "full-range" ? "Full range" : "Custom range",
    maxLtvPct: bpsToPct(market.ltvBps),
    liquidationThresholdPct: bpsToPct(market.collateralFactorBps),
    premiumBps: market.collateralRiskBps,
    suppliedUsd: collateralUsd,
    borrowedUsd: debtUsd,
    // What the market can borrow now: Σ over its Spoke's debt reserves of what both speed windows allow (not the cap headroom).
    availableUsd: poolBorrowables(market, reserves, assets, () => "", slices).reduce((acc, b) => acc + (b.availableNowUsd ?? 0), 0),
    utilizationPct: collateralUsd > 0 ? Math.min(100, (debtUsd / collateralUsd) * 100) : 0,
    // The LP fee APR of the market's range over the last 24 h (lib/windows.ts); 0 before the pool's first swap.
    supplyApyPct: pool24h.lpFeeAprPct ?? 0,
    borrowAprPct: headAsset ? rayToAprPct(marketBorrowRateRay(headAsset.drawnRateRay, market.collateralRiskBps)) : 0,
    tvlUsd: collateralUsd,
    volumeUsd: pool24h.volumeUsd,
    feesUsd: pool24h.feesUsd,
    lpPriceUsd: Number(BigInt(market.acceptedPrice)) / 1e8,
  };
}

/** The rate curve card: Hub parameters and the current point, base rate only. */
export function interestRateModel(slug: string, asset: HubAssetRow): InterestRateModel | null {
  if (!asset.rateCurve) return null;
  return {
    slug,
    optimalUtilizationPct: bpsToPct(asset.rateCurve.optimalUsageBps),
    slopeBelowOptimalPct: bpsToPct(asset.rateCurve.rateGrowthBeforeOptimalBps),
    slopeAboveOptimalPct: bpsToPct(asset.rateCurve.rateGrowthAfterOptimalBps),
    baseBorrowRatePct: bpsToPct(asset.rateCurve.baseDrawnRateBps),
    utilizationPct: bpsToPct(asset.utilizationBps),
    borrowAprPct: rayToAprPct(asset.drawnRateRay),
    updatedAt: asset.timestamp * 1000,
    source: "chain",
  };
}

/**
 * "Assets you can borrow" on a pool page: each debt reserve of the market's Spoke at this market's rate, with what the
 * market can borrow of it now under the speed limits and when more frees up (BOR-024).
 */
export function poolBorrowables(
  market: MarketRow,
  reserves: readonly WithSlug<SpokeReserveRow>[],
  assets: ReadonlyMap<string, HubAssetRow>,
  symbolOf: (asset: string) => string,
  slices: readonly HubAssetSpokeRow[],
): PoolBorrowable[] {
  return reserves
    .filter((r) => r.chainId === market.chainId && r.spoke === market.spoke && r.borrowable)
    .flatMap((r) => {
      const a = assets.get(hubAssetKey(r));
      if (!a) return [];
      const slice = slices.find((s) => s.spoke === r.spoke && hubAssetKey(s) === hubAssetKey(r));
      const available = slice ? spokeHeadroom(slice, a) : null;
      const symbol = symbolOf(r.asset);
      return [
        {
          id: r.slug,
          name: symbol,
          symbol,
          borrowAprPct: rayToAprPct(marketBorrowRateRay(a.drawnRateRay, market.collateralRiskBps)),
          availableNow: available === null ? null : tokens(available, a.decimals),
          availableNowUsd: available === null ? null : usd(available, a.decimals, a.priceUsd8),
          moreFrom: null,
        },
      ];
    })
    .sort((x, y) => x.name.localeCompare(y.name));
}

/**
 * "Collateral markets borrowing this asset" on a Borrow asset page: the Spoke's owed amount split by the market
 * whose accounts owe it. Shares are of the Σ over markets, which equals the Spoke's owed amount up to one unit per
 * account (each account rounds up).
 */
export function marketAllocation(
  reserve: SpokeReserveRow,
  asset: HubAssetRow,
  markets: readonly WithSlug<MarketRow>[],
  debts: readonly MarketReserveDebtRow[],
  contentOf: (marketSlug: string) => PageContent | null,
  symbolOf?: (token: string) => string,
): AllocationRow[] {
  const mine = debts.filter((d) => d.chainId === reserve.chainId && d.spoke === reserve.spoke && d.reserveId === reserve.reserveId && BigInt(d.debt) > 0n);
  const total = mine.reduce((acc, d) => acc + BigInt(d.debt), 0n);
  return markets
    .flatMap((m) => {
      if (m.chainId !== reserve.chainId || m.spoke !== reserve.spoke) return [];
      const d = mine.find((x) => x.integrationId === m.integrationId && x.marketId === m.marketId);
      if (!d && (!reserve.borrowable || !m.active)) return [];
      const debt = BigInt(d?.debt ?? "0");
      const valueUsd = usd(debt, asset.decimals, asset.priceUsd8);
      const collateralUsd = Number(BigInt(m.suppliedUsd8)) / 1e8;
      const content = contentOf(m.slug);
      // The pair's own symbols ("USDC / USDe"), never the manifest id ("univ4-USDC-USDe-100") a market without its
      // listing text carried, with icons that could not be split from it (Josue, 22 Dec).
      const tokenSymbols = symbolOf ? m.tokens.map((token) => symbolOf(token)) : undefined;
      const pairName = tokenSymbols && tokenSymbols.length === 2 ? tokenSymbols.join(" / ") : undefined;
      return [
        {
          id: chainMarketKey(m),
          poolSlug: m.slug,
          poolName: content?.name ?? pairName ?? m.name,
          ...(tokenSymbols ? { tokenSymbols } : {}),
          venueLabel: content?.venueLabel ?? "",
          sharePct: total > 0n ? Number((debt * 1_000_000n) / total) / 10_000 : 0,
          valueUsd,
          utilizationPct: collateralUsd > 0 ? Math.min(100, (valueUsd / collateralUsd) * 100) : 0,
          borrowAprPct: rayToAprPct(marketBorrowRateRay(asset.drawnRateRay, m.collateralRiskBps)),
        },
      ];
    })
    .sort((a, b) => b.sharePct - a.sharePct);
}

/** Σ of a CDP Spoke's market rows, for the check that they reconcile to the Spoke's owed amount. */
export function sumMarketDebt(debts: readonly MarketReserveDebtRow[], spoke: string, reserveId: string): bigint {
  return debts.filter((d) => d.spoke === spoke && d.reserveId === reserveId).reduce((acc, d) => acc + BigInt(d.debt), 0n);
}

/** The Lend page's allocation by Spoke: every slice with its share of the Hub's owed and added amounts. */
export function spokeAllocation(asset: HubAssetRow, slices: readonly HubAssetSpokeRow[]) {
  const owed = BigInt(asset.owed);
  const added = BigInt(asset.added);
  const share = (x: bigint, of: bigint) => (of > 0n ? Number((x * 1_000_000n) / of) / 10_000 : 0);
  return {
    rows: slices.map((s) => {
      const owedUsd = usd(s.owed, asset.decimals, asset.priceUsd8);
      const headroomUsd = s.kind === "cdp" ? usd(spokeHeadroom(s, asset), asset.decimals, asset.priceUsd8) : 0;
      // The Spoke's own line, as its Borrow asset page shows it: draw cap = owed + what it can still draw, and its
      // utilization of that line (never the Hub's).
      const drawCapUsd = owedUsd + headroomUsd;
      return {
        spoke: s.spoke,
        kind: s.kind,
        addedUsd: usd(s.added, asset.decimals, asset.priceUsd8),
        owedUsd,
        deficitUsd: usd(s.deficit, asset.decimals, asset.priceUsd8),
        shareOfOwedPct: share(BigInt(s.owed), owed),
        shareOfAddedPct: share(BigInt(s.owed), added),
        headroomUsd,
        drawCapUsd,
        utilizationPct: drawCapUtilizationPct(owedUsd, drawCapUsd),
      };
    }),
    idleUsd: usd(asset.liquidity, asset.decimals, asset.priceUsd8),
    blockNumber: asset.blockNumber,
  };
}
