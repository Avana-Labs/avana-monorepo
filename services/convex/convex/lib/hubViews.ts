// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { type HubAssetRow, type HubRow, rayToAprPct, rayToApyPct, usd } from "@avana/services-common/views";
import type { HubBreakdownRow, HubSummary, HubTotals, LendTokenTotals, LendTotals } from "./uiTypes.ts";

type Slugged<T> = T & { readonly slug: string };

export function totalsOf(assets: readonly HubAssetRow[]): HubTotals {
  let suppliedUsd = 0;
  let borrowedUsd = 0;
  let availableUsd = 0;
  for (const a of assets) {
    suppliedUsd += usd(a.added, a.decimals, a.priceUsd8);
    borrowedUsd += usd(a.owed, a.decimals, a.priceUsd8);
    availableUsd += usd(a.liquidity, a.decimals, a.priceUsd8);
  }
  return { suppliedUsd, borrowedUsd, availableUsd, utilizationPct: suppliedUsd > 0 ? Math.min(100, (borrowedUsd / suppliedUsd) * 100) : 0 };
}

function weighted(assets: readonly HubAssetRow[], rate: (a: HubAssetRow) => number): number {
  let weight = 0;
  let sum = 0;
  for (const a of assets) {
    const w = usd(a.added, a.decimals, a.priceUsd8);
    weight += w;
    sum += w * rate(a);
  }
  return weight > 0 ? sum / weight : 0;
}

const hubKey = (x: { chainId: number; hub: string }) => `${x.chainId}:${x.hub}`;

function breakdownRow(h: Slugged<HubRow>, label: string, assets: readonly HubAssetRow[]): HubBreakdownRow {
  return { chainId: h.chainId, hub: h.hub, slug: h.slug, label, tier: h.tier, lendAssets: assets.length, ...totalsOf(assets) };
}

export function lendTotals(
  hubs: readonly Slugged<HubRow>[],
  assets: readonly Slugged<HubAssetRow>[],
  labelOf: (h: { chainId: number; hub: string }) => string,
  symbolOf: (chainId: number, token: string) => string,
): LendTotals {
  const order = [...hubs].sort((x, y) => x.chainId - y.chainId || (x.tier || 99) - (y.tier || 99) || x.hub.localeCompare(y.hub));
  const rank = new Map(order.map((h, i) => [hubKey(h), i]));
  const byHub = order.map((h) => breakdownRow(h, labelOf(h), assets.filter((a) => hubKey(a) === hubKey(h))));
  const tokens = new Map<string, Slugged<HubAssetRow>[]>();
  for (const a of assets) tokens.set(`${a.chainId}:${a.underlying}`, [...(tokens.get(`${a.chainId}:${a.underlying}`) ?? []), a]);
  const byToken: LendTokenTotals[] = [...tokens.values()].map((list) => {
    const sorted = [...list].sort((x, y) => (rank.get(hubKey(x)) ?? 1e9) - (rank.get(hubKey(y)) ?? 1e9));
    const first = sorted[0]!;
    return {
      chainId: first.chainId,
      underlying: first.underlying,
      symbol: symbolOf(first.chainId, first.underlying),
      ...totalsOf(sorted),
      supplyApyPct: weighted(sorted, (a) => rayToApyPct(a.supplyRateRay)),
      hubs: sorted.map((a) => ({
        hub: a.hub,
        label: labelOf(a),
        slug: a.slug,
        ...totalsOf([a]),
        supplyApyPct: rayToApyPct(a.supplyRateRay),
        borrowAprPct: rayToAprPct(a.drawnRateRay),
      })),
    };
  });
  byToken.sort((x, y) => y.suppliedUsd - x.suppliedUsd || x.symbol.localeCompare(y.symbol));
  return { ...totalsOf(assets), hubCount: hubs.length, byHub, byToken };
}

export function hubSummary(hub: Slugged<HubRow>, label: string, assets: readonly HubAssetRow[]): HubSummary {
  const mine = assets.filter((a) => a.chainId === hub.chainId && a.hub === hub.hub);
  return {
    ...breakdownRow(hub, label, mine),
    recorded: true,
    applicationState: null,
    assetCount: hub.assetCount,
    lendSpokes: [...hub.lendSpokes],
    cdpSpokes: [...hub.cdpSpokes],
    blockNumber: hub.blockNumber,
  };
}
