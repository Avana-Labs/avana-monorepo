// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Top holders of a detail page, from the Spoke share ledger (lib/holders.ts) valued at the sampler's current rows.
//
//   holders.top({ chainId, scope, slug, limit? = 10, offset? = 0 }) → TopHolders | null  (null: no such page)
//     lend         Lend Spoke suppliers of the Hub asset, by supplied assets (shares × Hub added / added shares).
//     borrowAsset  borrowers of the CDP debt reserve, by drawn debt (shares × drawn index; risk premium excluded).
//     borrowPool   wallets by pledged collateral over every band of the market's token pair on its Spoke (each of its
//                  pools, frozen bands included), each band valued at its LPOracle's accepted price; `amount` and
//                  `totalAmount` are USD (2 decimals), as on a Loop page.
//     loop         every band market of the slug's pool (Full range and Custom range): each account's pledged
//                  collateral and its debt on the market's Spoke in USD, grouped by wallet, with its leverage. The bands'
//                  vault tokens differ, so `amount` and `totalAmount` are the collateral value in USD (2 decimals).
//   Accounts are shown by wallet (one proxy per wallet and market). `lastActivityAt` is the latest share-moving log of
//   the address in the scope, ms. Reads the largest holders of each reserve (`reserveHolders` by rank) and the
//   reserve's `shareTotals`, never every holder. A scope over several reserves (Lend reserves, Loop bands) counts a
//   wallet in two of them once while they hold `COUNT_SCAN` holders or fewer together, and once per reserve past that.
//
//   holders.rebuildFromLogs({ chainId, cursor? })  internal: replays the stored logs (30 days) into the ledger, for a
//                                                  deployment that adds it; each log is applied once.

import { v } from "convex/values";
import { RAY } from "@avana/services-common/views";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, query, type QueryCtx } from "./_generated/server";
import { holderWallets } from "./lib/proxyWallets.ts";
import { type HolderInput, type LoopHolderInput, type ReserveSide, type TopHolders, rankHolders, rankLoopers, recordShareLog, sharesToAddedAssets, sharesToDrawn, usdOf } from "./lib/holders.ts";

export type { HolderRow, TopHolders } from "./lib/holders.ts";

export const HOLDER_SCOPES = ["lend", "borrowAsset", "borrowPool", "loop"] as const;
export type HolderScope = (typeof HOLDER_SCOPES)[number];
const MAX_LIMIT = 100;
/** Holders a scope over several reserves reads in full, to count a wallet in two of them once. */
export const COUNT_SCAN = 2_000;
/** The most candidate accounts looked up for their wallet on one read. */
const MAX_NAMED = 200;
/** Most holders one reserve gives a ranking over several reserves. */
const MERGE_SCAN = 1_000;

type Held = Doc<"reserveHolders">;
type Totals = Doc<"shareTotals"> | null;

const byRank = (ctx: QueryCtx, chainId: number, r: ReserveSide) =>
  ctx.db.query("reserveHolders").withIndex("by_rank", (q) => q.eq("chainId", chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId).eq("side", r.side));

const totalsOf = (ctx: QueryCtx, chainId: number, r: ReserveSide): Promise<Totals> =>
  ctx.db.query("shareTotals").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId).eq("side", r.side)).unique();

/** The largest `take` holders of a reserve, with every holder tied with the last of them. */
async function largest(ctx: QueryCtx, chainId: number, r: ReserveSide, take: number): Promise<Held[]> {
  const rows = await byRank(ctx, chainId, r).order("desc").take(take);
  const last = rows.at(-1);
  if (!last || rows.length < take) return rows;
  const seen = new Set(rows.map((x) => x._id));
  const ties = await ctx.db
    .query("reserveHolders")
    .withIndex("by_rank", (q) => q.eq("chainId", chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId).eq("side", r.side).eq("rank", last.rank))
    .take(MERGE_SCAN);
  return [...rows, ...ties.filter((x) => !seen.has(x._id))];
}

/**
 * The holders that can rank in the first `need` of a scope over `reserves`, each with its row per reserve (null where it
 * holds nothing). `score` values a holder's shares of reserve `i` in one unit for all reserves. Every holder when the
 * reserves hold `COUNT_SCAN` or fewer together; else the largest of each reserve, read deeper until no unread holder
 * can outrank the `need`-th (each reserve's unread holders hold at most its last read row).
 */
async function candidates(
  ctx: QueryCtx,
  chainId: number,
  reserves: readonly ReserveSide[],
  totals: readonly Totals[],
  need: number,
  score: (i: number, shares: bigint) => number,
): Promise<{ rows: Map<string, (Held | null)[]>; complete: boolean }> {
  const complete = reserves.length > 1 && totals.reduce((s, t) => s + (t?.holders ?? 0), 0) <= COUNT_SCAN;
  let take = complete ? COUNT_SCAN : Math.max(1, need);
  for (;;) {
    const pages = await Promise.all(reserves.map((r) => (complete ? byRank(ctx, chainId, r).collect() : largest(ctx, chainId, r, take))));
    const rows = new Map<string, (Held | null)[]>();
    pages.forEach((page, i) => {
      for (const h of page) {
        const at = rows.get(h.holder) ?? reserves.map(() => null);
        at[i] = h;
        rows.set(h.holder, at);
      }
    });
    if (complete || reserves.length === 1) return { rows, complete: true };
    // A holder read in one reserve but not another: its row there, read by key.
    for (const [holder, at] of rows) {
      for (let i = 0; i < reserves.length; i++) {
        if (at[i] || pages[i]!.length < take) continue;
        const r = reserves[i]!;
        at[i] = await ctx.db
          .query("reserveHolders")
          .withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId).eq("side", r.side).eq("holder", holder))
          .unique();
      }
    }
    const scores = [...rows.values()].map((at) => at.reduce((s, h, i) => s + (h ? score(i, BigInt(h.shares)) : 0), 0)).sort((a, b) => b - a);
    const open = pages.map((p) => p.length >= take);
    const bound = pages.reduce((s, p, i) => s + (open[i] ? score(i, BigInt(p.at(-1)!.shares)) : 0), 0);
    if (!open.some(Boolean) || (scores.length >= need && scores[need - 1]! >= bound)) return { rows, complete: !open.some(Boolean) };
    if (take >= MERGE_SCAN) return { rows, complete: false };
    take = Math.min(MERGE_SCAN, take * 4);
  }
}

/** Holders of a scope: exact for one reserve or a complete read, else each reserve's count added up. */
function holderCount(rows: Map<string, unknown>, complete: boolean, totals: readonly Totals[]): number {
  if (totals.length === 1) return totals[0]?.holders ?? 0;
  return complete ? rows.size : totals.reduce((s, t) => s + (t?.holders ?? 0), 0);
}

/** The drawn index of a debt reserve: its Hub asset's, else the Spoke slice's owed per drawn share, else 1. */
async function drawnIndexOf(ctx: QueryCtx, r: Doc<"spokeReserves">): Promise<bigint> {
  const asset = await ctx.db.query("hubAssets").withIndex("by_key", (q) => q.eq("chainId", r.chainId).eq("hub", r.hub).eq("assetId", r.assetId)).unique();
  if (asset) return BigInt(asset.drawnIndexRay);
  const slice = await ctx.db.query("hubAssetSpokes").withIndex("by_key", (q) => q.eq("chainId", r.chainId).eq("hub", r.hub).eq("assetId", r.assetId).eq("spoke", r.spoke)).unique();
  return slice && BigInt(slice.drawnShares) > 0n ? (BigInt(slice.owed) * RAY) / BigInt(slice.drawnShares) : RAY;
}

/** Pledged vault-token units of supplied shares: the market's supplied units shared pro rata by supplied shares. */
function collateralUnits(totals: Totals, m: Doc<"markets">): (shares: bigint) => bigint {
  const total = totals ? BigInt(totals.shares) : 0n;
  return (shares) => (total > 0n && shares > 0n ? (shares * BigInt(m.suppliedUnits)) / total : 0n);
}

/** USD value of one account's drawn debt on its market's Spoke, every debt reserve at its oracle price. */
async function accountDebtUsd(ctx: QueryCtx, chainId: number, spoke: string, proxy: string): Promise<number> {
  let usd = 0;
  for (const b of await ctx.db.query("shareBalances").withIndex("by_user", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("side", "debt").eq("user", proxy)).collect()) {
    const shares = BigInt(b.shares);
    if (shares <= 0n) continue;
    const r = await ctx.db.query("spokeReserves").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("reserveId", b.reserveId)).unique();
    if (r) usd += usdOf(sharesToDrawn(shares, await drawnIndexOf(ctx, r)), r.decimals, r.debtPrice);
  }
  return usd;
}

interface PairOf {
  readonly chainId: number;
  readonly spoke: string;
  readonly slug: string;
  readonly pool: string;
  readonly tokens: readonly string[];
}
const pairOf = (m: PairOf) => (m.tokens.length === 2 ? m.tokens.map((t) => t.toLowerCase()).sort().join("/") : `pool:${m.pool.toLowerCase()}`);

/**
 * Every band market of `market`'s token pair on its Spoke (all its pools, frozen bands included), the market first: the
 * bands the app's `poolBandSlugs` gives a Borrow pool page.
 */
export async function pairBands<M extends PairOf>(ctx: QueryCtx, market: M): Promise<(M | Doc<"markets">)[]> {
  const pair = pairOf(market);
  const found = (await ctx.db.query("markets").withIndex("by_spoke", (q) => q.eq("chainId", market.chainId).eq("spoke", market.spoke)).collect()).filter(
    (m) => m.slug !== market.slug && pairOf(m) === pair,
  );
  return [market, ...found];
}

/** A holder's rows as ranking inputs, one per reserve it holds in. */
const heldInputs = (rows: Map<string, (Held | null)[]>, amount: (i: number, shares: bigint) => bigint): HolderInput[] =>
  [...rows.entries()].flatMap(([holder, at]) => at.flatMap((h, i) => (h ? [{ holder, amount: amount(i, BigInt(h.shares)), lastActivityAt: h.lastActivityAt }] : [])));

export async function topHolders(ctx: QueryCtx, a: { chainId: number; scope: HolderScope; slug: string; limit?: number; offset?: number }): Promise<TopHolders | null> {
  const page = { limit: Math.max(0, Math.min(MAX_LIMIT, Math.floor(a.limit ?? 10))), offset: Math.max(0, Math.floor(a.offset ?? 0)) };
  const need = page.offset + page.limit;
  const own = <T extends { chainId: number }>(rows: T[]) => rows.find((r) => r.chainId === a.chainId) ?? null;

  if (a.scope === "lend") {
    const asset = own(await ctx.db.query("hubAssets").withIndex("by_slug", (q) => q.eq("slug", a.slug)).collect());
    if (!asset) return null;
    const reserves = asset.lendReserves.map((lr) => ({ spoke: lr.spoke, reserveId: lr.reserveId, side: "supply" as const }));
    const totals = await Promise.all(reserves.map((r) => totalsOf(ctx, a.chainId, r)));
    const amount = (_: number, shares: bigint) => sharesToAddedAssets(shares, asset.added, asset.addedShares);
    const { rows, complete } = await candidates(ctx, a.chainId, reserves, totals, need, (i, s) => Number(amount(i, s)));
    const totalAmount = totals.reduce((s, t, i) => s + (t ? amount(i, BigInt(t.shares)) : 0n), 0n);
    return rankHolders(heldInputs(rows, amount), { decimals: asset.decimals, priceUsd8: asset.priceUsd8, ...page, leverage: false, totals: { holders: holderCount(rows, complete, totals), amount: totalAmount } });
  }

  if (a.scope === "borrowAsset") {
    const reserve = own(await ctx.db.query("spokeReserves").withIndex("by_slug", (q) => q.eq("slug", a.slug)).collect());
    if (!reserve) return null;
    const index = await drawnIndexOf(ctx, reserve);
    const r = { spoke: reserve.spoke, reserveId: reserve.reserveId, side: "debt" as const };
    const totals = [await totalsOf(ctx, a.chainId, r)];
    const amount = (_: number, shares: bigint) => sharesToDrawn(shares, index);
    const { rows, complete } = await candidates(ctx, a.chainId, [r], totals, need, (i, s) => Number(amount(i, s)));
    const totalAmount = totals[0] ? amount(0, BigInt(totals[0].shares)) : 0n;
    const by = await walletNames(ctx, a.chainId, [r], rows);
    return rankHolders(heldInputs(rows, amount).map((x) => ({ ...x, holder: by.name(x.holder) })), { decimals: reserve.decimals, priceUsd8: reserve.debtPrice, ...page, leverage: false, totals: { holders: -by.merged + holderCount(rows, complete, totals), amount: totalAmount } });
  }

  const market = own(await ctx.db.query("markets").withIndex("by_slug", (q) => q.eq("slug", a.slug)).collect());
  if (!market) return null;
  if (a.scope === "borrowPool") {
    // A Borrow pool page covers every band of every pool of its pair on its Spoke (the app's `poolBandSlugs`), frozen
    // bands that still hold pledges included, as its Total Pledged does: each band valued in USD at its accepted price.
    const bands = await pairBands(ctx, market);
    const reserves = bands.map((b) => ({ spoke: b.spoke, reserveId: b.reserveId, side: "supply" as const }));
    const totals = await Promise.all(reserves.map((r) => totalsOf(ctx, a.chainId, r)));
    const units = bands.map((b, i) => collateralUnits(totals[i]!, b));
    const usd = (i: number, shares: bigint) => usdOf(units[i]!(shares), bands[i]!.vaultDecimals, bands[i]!.acceptedPrice);
    const { rows, complete } = await candidates(ctx, a.chainId, reserves, totals, need, usd);
    const by = await walletNames(ctx, a.chainId, reserves, rows);
    const pledgers: LoopHolderInput[] = [...rows.entries()].map(([holder, at]) => ({
      holder: by.name(holder),
      collateralUsd: at.reduce((s, h, i) => s + (h ? usd(i, BigInt(h.shares)) : 0), 0),
      debtUsd: 0,
      lastActivityAt: Math.max(0, ...at.map((h) => h?.lastActivityAt ?? 0)),
    }));
    const totalUsd = totals.reduce((s, t, i) => s + (t ? usd(i, BigInt(t.shares)) : 0), 0);
    const ranked = rankLoopers(pledgers, { ...page, totals: { holders: holderCount(rows, complete, totals) - by.merged, usd: totalUsd } });
    return { ...ranked, rows: ranked.rows.map((r) => ({ ...r, leverage: null, debtUsd: null })) };
  }

  // A Loop page covers its pool's band markets (Full range and Custom range), each with its own vault token: every
  // account is valued in USD at its band's accepted price, then grouped by wallet.
  const pool = market.pool.toLowerCase();
  const found = (await ctx.db.query("markets").withIndex("by_spoke", (q) => q.eq("chainId", a.chainId).eq("spoke", market.spoke)).collect()).filter(
    (m) => m.pool.toLowerCase() === pool && m.integrationId === market.integrationId,
  );
  const bands = found.length > 0 ? found : [market];
  const reserves = bands.map((b) => ({ spoke: b.spoke, reserveId: b.reserveId, side: "supply" as const }));
  const totals = await Promise.all(reserves.map((r) => totalsOf(ctx, a.chainId, r)));
  const units = bands.map((b, i) => collateralUnits(totals[i]!, b));
  const usd = (i: number, shares: bigint) => usdOf(units[i]!(shares), bands[i]!.vaultDecimals, bands[i]!.acceptedPrice);
  const { rows, complete } = await candidates(ctx, a.chainId, reserves, totals, need, usd);
  const inputs = [...rows.entries()].map(([holder, at]) => ({
    holder,
    usd: at.reduce((s, h, i) => s + (h ? usd(i, BigInt(h.shares)) : 0), 0),
    at,
  }));
  // Debt and leverage only for the page's wallets: each of their accounts on a band, by its own debt.
  const by = await walletNames(ctx, a.chainId, reserves, rows);
  const walletUsd = new Map<string, number>();
  for (const x of inputs) walletUsd.set(by.name(x.holder), (walletUsd.get(by.name(x.holder)) ?? 0) + x.usd);
  const shown = new Set(
    [...walletUsd.entries()]
      .filter(([, total]) => total > 0)
      .sort(([x, a1], [y, b1]) => b1 - a1 || x.localeCompare(y))
      .slice(page.offset, need)
      .map(([wallet]) => wallet),
  );
  const loopers: LoopHolderInput[] = [];
  for (const x of inputs) {
    let debtUsd = 0;
    let lastActivityAt = Math.max(0, ...x.at.map((h) => h?.lastActivityAt ?? 0));
    if (shown.has(by.name(x.holder))) {
      for (let i = 0; i < bands.length; i++) {
        if (!x.at[i]) continue;
        const band = bands[i]!;
        const accounts = await ctx.db
          .query("shareBalances")
          .withIndex("by_reserve_holder", (q) => q.eq("chainId", a.chainId).eq("spoke", band.spoke).eq("reserveId", band.reserveId).eq("side", "supply").eq("holder", x.holder))
          .collect();
        for (const b of accounts) {
          if (BigInt(b.shares) <= 0n) continue;
          const debts = await ctx.db.query("shareBalances").withIndex("by_user", (q) => q.eq("chainId", a.chainId).eq("spoke", band.spoke).eq("side", "debt").eq("user", b.user)).collect();
          lastActivityAt = Math.max(lastActivityAt, ...debts.map((d) => d.lastActivityAt));
          debtUsd += await accountDebtUsd(ctx, a.chainId, band.spoke, b.user);
        }
      }
    }
    loopers.push({ holder: by.name(x.holder), collateralUsd: x.usd, debtUsd, lastActivityAt });
  }
  const totalUsd = totals.reduce((s, t, i) => s + (t ? usd(i, BigInt(t.shares)) : 0), 0);
  return rankLoopers(loopers, { ...page, totals: { holders: holderCount(rows, complete, totals) - by.merged, usd: totalUsd } });
}

/**
 * The wallet behind each candidate account of a CDP page, as its Activity names it (lib/proxyWallets.ts). Applied
 * before ranking, so a wallet with an account per band is one row; `merged` is how many accounts that folded away.
 */
async function walletNames(ctx: QueryCtx, chainId: number, reserves: readonly ReserveSide[], rows: Map<string, unknown>): Promise<{ name: (holder: string) => string; merged: number }> {
  const holders = [...rows.keys()];
  const wallets = await holderWallets(ctx, chainId, reserves, holders.slice(0, MAX_NAMED));
  const name = (holder: string) => wallets.get(holder) ?? holder;
  return { name, merged: holders.length - new Set(holders.map(name)).size };
}

export const top = query({
  args: {
    chainId: v.number(),
    scope: v.union(v.literal("lend"), v.literal("borrowAsset"), v.literal("borrowPool"), v.literal("loop")),
    slug: v.string(),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
  },
  handler: (ctx, a): Promise<TopHolders | null> => topHolders(ctx, a),
});

/**
 * Replays stored logs into the share ledger, 400 per call in import order; call again with the returned cursor until
 * `done`. A log already in the ledger is skipped, so a run that overlaps the scheduled import changes nothing twice.
 * The import keeps 30 days of logs: an older deployment needs the import rebuild (README, "Rebuild") instead.
 */
export const rebuildFromLogs = internalMutation({
  args: { chainId: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { chainId, cursor }) => {
    const page = await ctx.db.query("ingestedLogs").withIndex("by_at").paginate({ cursor: cursor ?? null, numItems: 400 });
    let applied = 0;
    for (const l of page.page) {
      if (l.chainId !== chainId) continue;
      await recordShareLog(ctx, chainId, { kind: l.kind, address: l.address, args: l.args as Record<string, unknown>, blockNumber: l.blockNumber, logIndex: l.logIndex, txHash: l.txHash }, l.at);
      applied++;
    }
    return { cursor: page.continueCursor, done: page.isDone, scanned: applied };
  },
});
