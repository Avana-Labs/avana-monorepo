// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The detail-page cards, one reader each, keyed by page slug. The `borrow/*` and `lend/*` modules expose them as
// queries under the names the app calls; `detailHydration` batches them per page.

import type { QueryCtx } from "./_generated/server";
import { aboutContractRows } from "./lib/aboutContracts.ts";
import { explorerLinks } from "./lib/explorer.ts";
import { chainMarketKey, chainSlug, feeTierLabel, liquidationBonusBps, marketKey } from "./lib/format.ts";
import { hubAssetKey, interestRateModel, marketAllocation, poolBorrowables, headlineReserve } from "./lib/pages.ts";
import { marketScorer } from "./lib/riskInputs.ts";
import { RISK_MODEL } from "./lib/riskScore.ts";
import { marketRisk } from "./lib/riskTotals.ts";
import { assetRiskParameters, contentRiskAssessment, debtRiskAssessment, lendRiskAssessment, lendRiskParameters, liquidationRisk, poolRiskAssessment, poolRiskParameters, spokePremiumRange, type LiquidationWindow } from "./lib/riskViews.ts";
import { MAX_SPOKE_CAP } from "@avana/services-common/views";
import type { ChangelogRow, ContractAddressRow, PageScope } from "./lib/uiTypes.ts";
import { type World, bySlug, contentOf, hubLabelOf, lendKey, marketVenue, reserveKey, seriesNow, sliceOf, symbolOf } from "./model.ts";
import { liquidationTotals } from "./lib/rollups.ts";
import { reserveFlags } from "./lib/activity.ts";
import { pairBands } from "./holders.ts";
import { liquidationPricing } from "./rollups.ts";
import type { HubAssetDoc, MarketDoc, SpokeReserveDoc } from "./model.ts";

const contentScope = (s: PageScope) => s;

function pageKey(w: World, scope: PageScope, slug: string): { chainId: number; key: string } | null {
  const row = bySlug(w, scope, slug);
  if (!row) return null;
  if (scope === "lend") return { chainId: row.chainId, key: lendKey(row as HubAssetDoc) };
  if (scope === "asset") return { chainId: row.chainId, key: reserveKey(row as SpokeReserveDoc) };
  return { chainId: row.chainId, key: marketKey(row as MarketDoc) };
}

/** How a changelog row names the event that made the change ("Risk configuration update"), from its raw kind. */
const CHANGE_SOURCES: Readonly<Record<string, string>> = {
  "AaveSpoke.AddDynamicReserveConfig": "Risk configuration added",
  "AaveSpoke.UpdateDynamicReserveConfig": "Risk configuration update",
  "AaveSpoke.UpdateReserveConfig": "Reserve configuration update",
  "AaveHub.UpdateAssetConfig": "Asset configuration update",
  "AaveHub.UpdateSpokeConfig": "Spoke configuration update",
  "MarketRegistry.MarketOffboarding": "Market offboarding",
};

/** A raw event kind as words: the mapped label, else the event name split ("SetOracle" → "Set oracle"). */
export function changeSourceLabel(kind: string): string {
  const known = CHANGE_SOURCES[kind];
  if (known) return known;
  const name = kind.split(".").pop() ?? kind;
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** A pool's fee tier from its market's name ("univ4-USDC-GHO-100" → "0.01%"), null when the name carries none. */
export function feeTierOfName(name: string): string | null {
  const pips = /-(\d{2,7})$/.exec(name.trim());
  return pips ? feeTierLabel(Number(pips[1])) : null;
}

export async function readChangelog(ctx: QueryCtx, w: World, scope: PageScope, slug: string): Promise<ChangelogRow[]> {
  const page = pageKey(w, scope, slug);
  if (!page) return [];
  const full = `${page.chainId}:${page.key}`;
  const rows = await ctx.db
    .query("parameterChanges")
    .withIndex("by_scope", (q) => q.eq("scope", scope).eq("chainId", page.chainId).eq("key", full))
    .order("desc")
    .take(50);
  const deployment = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", page.chainId)).unique();
  // Through explorerLinks, like every other link: a local chain's row (anvil's RPC URL) gets no link, not a 404.
  const explorer = explorerLinks(deployment?.explorerUrl);
  const market = scope === "pool" ? bySlug(w, scope, slug) as MarketDoc : null;
  // A band's "Reserve status" rows come below, with the pair's other bands, each named by its band.
  const observations: { id: string; parameter: string; current: string; previous: string; at: number; txHash: string; source: string; order: number; track?: string; band?: string }[] = rows
    .filter((r) => !(market && r.parameter === "Reserve status"))
    .map((r) => ({
      // A row recorded before 23 Dec names a Lend Spoke's add cap "Supply cap"; the pages say Deposit.
      id: String(r._id), parameter: r.parameter === "Supply cap" ? "Deposit cap" : r.parameter, current: r.current, previous: r.previous,
      at: r.at, txHash: r.txHash, source: r.source, order: r._creationTime,
    }));
  // Older imports could see the config event before their first market snapshot. Recover the actual event
  // values and timestamps from the retained logs, without using today's configuration as history.
  if (market) {
    const events = (address: string, kind: string) => ctx.db.query("ingestedLogs")
      .withIndex("by_contract_event", (q) => q.eq("chainId", page.chainId).eq("address", address).eq("kind", kind));
    // One reserve's events of a kind, by index: never the Spoke's other reserves' logs (23 Dec: 1,000 read per page).
    const reserveEvents = (kind: string, reserveId: string, n: number) => ctx.db.query("ingestedLogs")
      .withIndex("by_contract_event_reserve", (q) => q.eq("chainId", page.chainId).eq("address", market.spoke).eq("kind", kind).eq("args.reserveId", reserveId))
      .order("desc")
      .take(n);
    const dynamic = await Promise.all(["AaveSpoke.AddDynamicReserveConfig", "AaveSpoke.UpdateDynamicReserveConfig"].map((kind) => reserveEvents(kind, market.reserveId, 50)));
    const current = new Set(observations.map((r) => `${r.txHash}:${r.parameter}:${r.current}`));
    const add = (r: (typeof dynamic)[number][number], parameter: string, value: number) => {
      if (!Number.isFinite(value)) return;
      const next = `${value / 100}%`;
      const key = `${r.txHash}:${parameter}:${next}`;
      if (current.has(key)) return;
      current.add(key);
      observations.push({
        id: `${r.key}:${parameter}`, parameter, current: next, previous: "—",
        at: r.at, txHash: r.txHash, source: r.kind, order: r._creationTime,
      });
    };
    for (const r of dynamic.flat()) {
      add(r, "Collateral factor", Number(r.args.config?.collateralFactor));
      add(r, "Max liquidation bonus", liquidationBonusBps(Number(r.args.config?.maxLiquidationBonus)));
    }
    const manager = deployment?.integrations?.find((i) => i.integrationId === market.integrationId)?.riskModule;
    if (manager) {
      const field = market.kind === "full-range" ? "args.fullRange" : "args.customRange";
      const listing = await events(manager, "RiskModule.PoolListed").filter((q) => q.eq(q.field(field), market.marketId)).first();
      if (listing) add(listing, "Max LTV", Number(listing.args.ltvBps));
    }
    // Freezes and unfreezes of every band of the pair's pools on the Spoke (the page covers them all; 22 Dec: the old
    // wide bands frozen after the relist), named by band ("Custom range": Active → Frozen). From the stored status
    // changes and, for those imported before they were recorded, the retained `UpdateReserveConfig` logs. When the pair
    // has bands in several pools (two fee tiers), each row names its pool's fee tier: two "Custom range: Active →
    // Frozen" rows read the same (23 Dec).
    const bands = await pairBands(ctx, market);
    const severalPools = new Set(bands.map((b) => b.pool.toLowerCase())).size > 1;
    for (const band of bands) {
      const track = `${page.chainId}:${marketKey(band)}`;
      const configLogs = await reserveEvents("AaveSpoke.UpdateReserveConfig", band.reserveId, 100);
      const fee = severalPools ? feeTierOfName(band.name) : null;
      const stored = await ctx.db
        .query("parameterChanges")
        .withIndex("by_parameter", (q) => q.eq("chainId", page.chainId).eq("scope", "pool").eq("key", track).eq("parameter", "Reserve status"))
        .collect();
      const seen = new Set(stored.map((s) => s.txHash));
      const statuses = [
        ...stored.map((s) => ({ id: String(s._id), at: s.at, txHash: s.txHash, current: s.current, order: s._creationTime })),
        ...configLogs
          .filter((l) => !seen.has(l.txHash))
          .map((l) => ({ id: `${l.key}:status`, at: l.at, txHash: l.txHash, current: reserveFlags((l.args.config ?? {}) as Record<string, unknown>), order: l._creationTime })),
      ].sort((x, y) => x.at - y.at || x.order - y.order);
      let previous = "active";
      for (const s of statuses) {
        if (s.current === previous) continue;
        // A pool relisted with a new band of the same kind: the older band is the previous one, so its freeze never
        // reads as the band the page shows (23 Dec: "Custom range · 0.01% Active → Frozen" beside an active one).
        const replaced = bands.some((b) => b !== band && b.kind === band.kind && b.pool.toLowerCase() === band.pool.toLowerCase() && BigInt(b.marketId) > BigInt(band.marketId));
        const parameter = band.kind === "full-range" ? (replaced ? "Previous full range" : "Full range") : replaced ? "Previous custom range" : "Custom range";
        observations.push({ ...s, parameter, previous, source: "AaveSpoke.UpdateReserveConfig", track, ...(fee ? { band: fee } : {}) });
        previous = s.current;
      }
    }
  }
  observations.sort((a, b) => a.at - b.at || a.order - b.order);
  const lastByParameter = new Map<string, string>();
  return observations.map((r) => {
    const previous = lastByParameter.get(r.track ?? r.parameter) ?? r.previous;
    lastByParameter.set(r.track ?? r.parameter, r.current);
    const href = explorer?.tx(r.txHash);
    return {
      id: r.id,
      parameter: r.parameter,
      previous,
      current: r.current,
      date: new Date(r.at).toISOString().slice(0, 10),
      // The change's time (ms), so two changes of one day keep their order on the page.
      at: r.at,
      ...(r.band ? { band: r.band } : {}),
      source: changeSourceLabel(r.source),
      executor: "Governance",
      category: "Risk",
      ...(href ? { href } : {}),
    };
  }).filter((r) => r.current !== r.previous).reverse().slice(0, 50);
}

export async function readContent(ctx: QueryCtx, w: World, scope: PageScope, slug: string) {
  const page = pageKey(w, scope, slug);
  const row = page ? contentOf(w, contentScope(scope), page.chainId, page.key) : null;
  if (!page) return null;
  // The long text lives in `marketContentText`; a row not yet moved still carries it.
  const text = row
    ? await ctx.db.query("marketContentText").withIndex("by_key", (q) => q.eq("scope", contentScope(scope)).eq("chainId", page.chainId).eq("key", page.key)).unique()
    : null;
  const c = row ? { ...row, ...(text ? { longText: text.longText, stats: text.stats, history: text.history, faqs: text.faqs } : {}) } : null;
  const market = scope === "pool" ? bySlug(w, scope, slug) as MarketDoc : null;
  let description = scope === "lend" ? c?.longText || c?.description : c?.description;
  if (!description && scope === "lend") {
    const asset = bySlug(w, scope, slug) as HubAssetDoc;
    const symbol = symbolOf(w, asset.chainId, asset.underlying);
    const hub = hubLabelOf(w, asset.chainId, asset.hub);
    description = `Deposit ${symbol} through the Lend Spoke of ${hub}. Deposits share one liquidity pool. Borrowing Spokes on the same Hub can draw from it within their credit limits. Depositors earn the variable Hub deposit rate, funded by borrower interest after the reserve factor. You can withdraw up to your balance when the Hub has idle liquidity. A deficit the Umbrella does not cover can reduce liquidity available to withdraw.`;
  }
  if (!description && market) {
    const venue = await marketVenue(ctx, market);
    const pair = market.tokens.map((token) => symbolOf(w, market.chainId, token)).join(" / ");
    const range = market.kind === "full-range" ? "Full range" : "Custom range";
    const label = hubLabelOf(w, market.chainId, market.hub);
    const hub = label.endsWith("Hub") ? label : `${label} Hub`;
    description = `${range} ${pair} liquidity${venue ? ` on ${venue}` : ""} can be pledged as collateral in the ${hub}. Borrowing capacity depends on the credited value of your position and this market's lending parameters.`;
  }
  return {
    description: description ?? "",
    // The About card's full text when the listing gives one (the card folds it behind "read more").
    ...(c?.longText ? { longText: c.longText } : {}),
    stats: c?.stats ?? [],
    history: c?.history ?? [],
    faqs: c?.faqs ?? [],
    ...(c?.links ? { links: c.links } : {}),
    ...(c?.risk ? { risk: c.risk } : {}),
    changelog: await readChangelog(ctx, w, scope, slug),
  };
}

export function readInterestRateModel(w: World, scope: "lend" | "asset", slug: string) {
  const row = bySlug(w, scope, slug);
  if (!row) return null;
  const asset = scope === "lend" ? (row as HubAssetDoc) : w.assetsByKey.get(hubAssetKey(row as SpokeReserveDoc));
  return asset ? interestRateModel(slug, asset) : null;
}

export function readRiskParameters(w: World, scope: PageScope, slug: string) {
  const row = bySlug(w, scope, slug);
  if (!row) return null;
  if (scope === "lend") {
    const a = row as HubAssetDoc;
    return lendRiskParameters(slug, a, w.slices.filter((s) => s.chainId === a.chainId && s.hub === a.hub && s.assetId === a.assetId), symbolOf(w, a.chainId, a.underlying));
  }
  if (scope === "asset") {
    const r = row as SpokeReserveDoc;
    const a = w.assetsByKey.get(hubAssetKey(r));
    const s = sliceOf(w, r);
    return a && s ? assetRiskParameters(slug, r, s, a, symbolOf(w, r.chainId, r.asset)) : null;
  }
  const m = row as MarketDoc;
  const head = headlineReserve(w.reserves.filter((r) => r.chainId === m.chainId), m.spoke);
  const asset = head ? w.assetsByKey.get(hubAssetKey(head)) : undefined;
  // The draw caps of what the market can borrow, as its asset pages state each one: the room left, which falls as people
  // borrow, stood under "Borrow cap · The most this market lets borrowers draw in total".
  const caps = w.reserves
    .filter((r) => r.chainId === m.chainId && r.spoke === m.spoke && r.borrowable)
    .map((r) => {
      const slice = sliceOf(w, r);
      const priced = w.assetsByKey.get(hubAssetKey(r));
      return slice && priced && BigInt(slice.drawCap) !== MAX_SPOKE_CAP ? (Number(slice.drawCap) * Number(priced.priceUsd8)) / 1e8 : null;
    });
  const borrowCapUsd = caps.length > 0 && caps.every((x) => x !== null) ? caps.reduce<number>((acc, x) => acc + (x ?? 0), 0) : null;
  return poolRiskParameters(slug, m, asset?.drawnRateRay ?? null, borrowCapUsd);
}

/**
 * The risk card. A collateral market shows its own premium plus any risk text its listing published; a Lend or Borrow
 * asset page shows its listed risk text, and hides the card when the listing published none.
 */
export function readRisk(w: World, scope: PageScope, slug: string) {
  const page = pageKey(w, scope, slug);
  const c = page ? contentOf(w, scope, page.chainId, page.key) : null;
  if (scope === "pool") {
    const m = bySlug(w, "pool", slug) as MarketDoc | null;
    if (!m) return null;
    const head = headlineReserve(w.reserves.filter((r) => r.chainId === m.chainId), m.spoke);
    const asset = head ? w.assetsByKey.get(hubAssetKey(head)) : undefined;
    return poolRiskAssessment(m, c?.risk, asset?.drawnRateRay ?? null);
  }
  if (scope === "asset") {
    const r = bySlug(w, "asset", slug) as SpokeReserveDoc | null;
    // The Spoke's own markets, as its Risk Module's premium row reads them: one source for the card.
    const range = r ? spokePremiumRange(r, w.markets) : null;
    if (r && range) return debtRiskAssessment(range, c?.symbol ?? symbolOf(w, r.chainId, r.asset), c?.risk);
  }
  if (scope === "lend") {
    const a = bySlug(w, "lend", slug) as HubAssetDoc | null;
    if (a) return lendRiskAssessment(a, c?.symbol ?? symbolOf(w, a.chainId, a.underlying), c?.risk);
  }
  return contentRiskAssessment(c?.risk, `${c?.name ?? slug} risk`);
}

/**
 * `readRisk` with the pool's stored risk score (riskScores.ts): the score and level come from the job, and each
 * scored input is added to the card's metrics (`score:<id>`, its points in `points`).
 */
export async function readRiskScored(ctx: QueryCtx, w: World, scope: PageScope, slug: string) {
  const card = readRisk(w, scope, slug);
  if (!card || scope !== "pool") return card;
  const m = bySlug(w, "pool", slug) as MarketDoc | null;
  const stored = m
    ? await ctx.db
        .query("riskScores")
        .withIndex("by_market", (q) => q.eq("chainId", m.chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
        .unique()
    : null;
  if (!m) return card;
  // A score stored by an older model waits for the next hourly run: the page scores the market itself until then.
  const scored = stored?.model === RISK_MODEL ? stored : await marketScorer(ctx, w, Date.now())(m);
  const factors = scored.factors.filter((x) => x.value !== "—");
  const scoredLabels = new Set(factors.map((x) => x.label));
  return {
    ...card,
    score: scored.score,
    level: scored.level,
    metrics: [
      ...card.metrics.filter((x) => !scoredLabels.has(x.label)),
      ...factors.map((x) => ({ id: `score:${x.id}`, label: x.label, value: x.value, points: x.points, hint: `${x.points} of the score (${scored.model})` })),
    ],
  };
}

export function readPoolBorrowables(w: World, slug: string) {
  const m = bySlug(w, "pool", slug) as MarketDoc | null;
  return m ? poolBorrowables(m, w.reserves, w.assetsByKey, (t) => symbolOf(w, m.chainId, t), w.slices) : [];
}

export function readAllocationForAsset(w: World, slug: string) {
  const r = bySlug(w, "asset", slug) as SpokeReserveDoc | null;
  const a = r ? w.assetsByKey.get(hubAssetKey(r)) : undefined;
  if (!r || !a) return [];
  return marketAllocation(r, a, w.markets.filter((m) => m.chainId === r.chainId && m.spoke === r.spoke), w.debts, (s) => {
    const m = w.markets.find((x) => x.slug === s);
    return m ? contentOf(w, "pool", m.chainId, marketKey(m)) : null;
  }, (token) => symbolOf(w, r.chainId, token));
}

/** Liquidation activity of one market over the last 24 h and the 24 h before, and accounts below 1.10. */
export async function readLiquidationRisk(ctx: QueryCtx, w: World, slug: string) {
  const m = bySlug(w, "pool", slug) as MarketDoc | null;
  if (!m) return null;
  const now = (await seriesNow(ctx, m.chainId)) * 1000;
  const logs = await ctx.db
    .query("ingestedLogs")
    .withIndex("by_market", (q) => q.eq("marketKey", chainMarketKey(m)).gte("at", now - 2 * 86_400_000))
    .collect();
  // Each event is valued at the price of its hour (rollups.ts), not today's price.
  const pricing = await liquidationPricing(ctx, w, m, now - 2 * 86_400_000);
  const window = (from: number, to: number): LiquidationWindow => liquidationTotals(logs as never, from, to, pricing);
  // The market's stored sums, not every position (lib/riskTotals.ts).
  const { walletsAtRisk, collateralAtRiskUsd } = await marketRisk(ctx, m);
  const risk = { walletsAtRisk, collateralAtRiskUsd };
  const day = new Date(now).toISOString().slice(0, 10);
  return liquidationRisk(slug, day, { ...window(now - 86_400_000, now), ...risk }, { ...window(now - 2 * 86_400_000, now - 86_400_000), ...risk });
}

/** The About card's contract slots of a page (lib/aboutContracts.ts), linked to the explorer of the page's chain. */
export async function readAddresses(ctx: QueryCtx, w: World, scope: PageScope, slug: string): Promise<ContractAddressRow[]> {
  const row = bySlug(w, scope, slug);
  if (!row) return [];
  const dep = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", row.chainId)).unique();
  return aboutContractRows(scope, slug, chainSlug(row.chainId), row, dep);
}

/** The page identity the detail builders fall back on (the app's per-product `getMarket`). */
export function readSiloedMarket(w: World, scope: PageScope, slug: string) {
  const row = bySlug(w, scope, slug);
  if (!row) return null;
  const page = pageKey(w, scope, slug)!;
  const c = contentOf(w, scope, page.chainId, page.key);
  const pool = scope === "pool" ? row as MarketDoc : null;
  const pair = pool?.tokens.map((token) => symbolOf(w, row.chainId, token)).join(" / ");
  const fallback =
    pool
      ? { name: pair || pool.name, symbol: pool.symbol }
      : { name: symbolOf(w, row.chainId, scope === "lend" ? (row as HubAssetDoc).underlying : (row as SpokeReserveDoc).asset), symbol: "" };
  return {
    slug,
    kind: scope,
    scope,
    chainId: row.chainId,
    name: pair || c?.name || fallback.name,
    symbol: c?.symbol ?? (fallback.symbol || fallback.name),
    ...(c?.venueLabel ? { venueLabel: c.venueLabel } : {}),
    ...(c?.category ? { category: c.category } : {}),
    ...(c?.description ? { description: c.description } : {}),
    ...(c?.iconUrl ? { iconUrl: c.iconUrl } : {}),
    ...(c?.visuals ? { visuals: c.visuals } : {}),
    ...(c?.resources ? { resources: c.resources } : {}),
    ...(c?.links ? { links: c.links } : {}),
  };
}
