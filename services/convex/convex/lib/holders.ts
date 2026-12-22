// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Spoke share ledger behind the top-holder lists (holders.ts). The import (ingest/apply.ts `applyPage`) turns each
// Aave V4 Spoke log into share movements per user and side, stores one `shareEvents` row per movement and folds it
// into `shareBalances`; `rewindShareRows` deletes the rows above a checkpoint and refolds the users they touched.
// Supplied shares come from `Supply`, `Withdraw` and a liquidation's collateral shares; drawn shares from `Borrow`,
// `Repay`, a liquidation's debt shares and `ReportDeficit` (a reset to zero, as the indexer's `account_debt` does).
// Each balance written here is summed into its holder's `reserveHolders` row and its reserve's `shareTotals`, so a
// top-holder list reads the largest holders and the totals, never every holder.

import { RAY } from "@avana/services-common/views";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { tryNormalizeWallet } from "./wallet.ts";

export type ShareSide = "supply" | "debt";

export interface ShareMove {
  readonly spoke: string;
  readonly reserveId: string;
  readonly user: string;
  readonly side: ShareSide;
  readonly delta: bigint;
  readonly reset?: true;
}

/** The fields of an export record (or a stored `ingestedLogs` row) the ledger reads. */
export interface ShareLog {
  readonly kind: string;
  readonly address: string;
  readonly args: Readonly<Record<string, unknown>>;
  readonly blockNumber: string;
  readonly logIndex: number;
  readonly txHash: string;
}

/** Record kinds that move shares. */
export const SHARE_KINDS: ReadonlySet<string> = new Set([
  "AaveSpoke.Supply",
  "AaveSpoke.Withdraw",
  "AaveSpoke.Borrow",
  "AaveSpoke.Repay",
  "AaveSpoke.LiquidationCall",
  "AaveSpoke.ReportDeficit",
]);

const lower = (x: unknown) => String(x).toLowerCase();
const big = (x: unknown) => (x === undefined || x === null || x === "" ? 0n : BigInt(String(x)));
const truthy = (x: unknown) => x === true || x === "true";

/** The share movements of one Spoke log; none for another kind. */
export function shareMovesOf(r: Pick<ShareLog, "kind" | "address" | "args">): ShareMove[] {
  const a = r.args;
  const spoke = lower(r.address);
  const move = (reserveId: unknown, user: unknown, side: ShareSide, delta: bigint): ShareMove => ({ spoke, reserveId: String(reserveId), user: lower(user), side, delta });
  switch (r.kind) {
    case "AaveSpoke.Supply":
      return [move(a.reserveId, a.user, "supply", big(a.suppliedShares))];
    case "AaveSpoke.Withdraw":
      return [move(a.reserveId, a.user, "supply", -big(a.withdrawnShares))];
    case "AaveSpoke.Borrow":
      return [move(a.reserveId, a.user, "debt", big(a.drawnShares))];
    case "AaveSpoke.Repay":
      return [move(a.reserveId, a.user, "debt", -big(a.drawnShares))];
    case "AaveSpoke.LiquidationCall": {
      const out = [move(a.debtReserveId, a.user, "debt", -big(a.drawnSharesLiquidated)), move(a.collateralReserveId, a.user, "supply", -big(a.collateralSharesLiquidated))];
      const toLiquidator = big(a.collateralSharesToLiquidator);
      if (truthy(a.receiveShares) && toLiquidator > 0n) out.push(move(a.collateralReserveId, a.liquidator, "supply", toLiquidator));
      return out.filter((m) => m.delta !== 0n);
    }
    case "AaveSpoke.ReportDeficit":
      return [{ ...move(a.reserveId, a.user, "debt", 0n), reset: true }];
    default:
      return [];
  }
}

/** Folds movements in log order: a reset sets the shares to zero, every other movement adds its delta. */
export function foldShares(moves: readonly { readonly delta: bigint | string; readonly reset?: boolean }[]): bigint {
  let shares = 0n;
  for (const m of moves) shares = m.reset ? 0n : shares + BigInt(m.delta);
  return shares;
}

const holderKey = (m: { spoke: string; reserveId: string; side: ShareSide; user: string }) => `${m.spoke}|${m.reserveId}|${m.side}|${m.user}`;

/** Writes the share rows of one log (once: a log already stored writes nothing). `at` is the block time in ms. */
export async function recordShareLog(ctx: MutationCtx, chainId: number, r: ShareLog, at: number): Promise<void> {
  if (!SHARE_KINDS.has(r.kind)) return;
  const moves = shareMovesOf(r);
  if (moves.length === 0) return;
  const seen = await ctx.db.query("shareEvents").withIndex("by_log", (q) => q.eq("chainId", chainId).eq("txHash", r.txHash).eq("logIndex", r.logIndex)).first();
  if (seen) return;
  for (const m of moves) {
    await ctx.db.insert("shareEvents", {
      chainId,
      spoke: m.spoke,
      reserveId: m.reserveId,
      side: m.side,
      user: m.user,
      delta: m.delta.toString(10),
      ...(m.reset ? { reset: true } : {}),
      blockNumber: r.blockNumber,
      logIndex: r.logIndex,
      txHash: r.txHash,
      at,
    });
    const existing = await balanceOf(ctx, chainId, m);
    const shares = m.reset ? 0n : BigInt(existing?.shares ?? "0") + m.delta;
    const row = { shares: shares.toString(10), lastActivityAt: Math.max(existing?.lastActivityAt ?? 0, at), blockNumber: r.blockNumber };
    const holder = existing?.holder ?? (await holderOf(ctx, chainId, m.spoke, m.user));
    if (existing) await ctx.db.patch(existing._id, row);
    else await ctx.db.insert("shareBalances", { chainId, spoke: m.spoke, reserveId: m.reserveId, side: m.side, user: m.user, holder, ...row });
    await refreshHolder(ctx, chainId, m, holder);
  }
}

/** Shares as an index key: 78 digits (a uint256 has at most 78). */
export function rankOf(shares: bigint): string {
  return shares.toString(10).padStart(78, "0");
}

export type ReserveSide = { readonly spoke: string; readonly reserveId: string; readonly side: ShareSide };

/**
 * Sums a holder's accounts in one reserve into its `reserveHolders` row (positive shares, latest activity) and moves the
 * reserve's `shareTotals` by the change. Read again from the balances each time, so a rerun changes nothing.
 */
export async function refreshHolder(ctx: MutationCtx, chainId: number, m: ReserveSide, holder: string): Promise<void> {
  const balances = await ctx.db
    .query("shareBalances")
    .withIndex("by_reserve_holder", (q) => q.eq("chainId", chainId).eq("spoke", m.spoke).eq("reserveId", m.reserveId).eq("side", m.side).eq("holder", holder))
    .collect();
  let shares = 0n;
  let lastActivityAt = 0;
  for (const b of balances) {
    const s = BigInt(b.shares);
    if (s > 0n) shares += s;
    lastActivityAt = Math.max(lastActivityAt, b.lastActivityAt);
  }
  const row = await ctx.db
    .query("reserveHolders")
    .withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", m.spoke).eq("reserveId", m.reserveId).eq("side", m.side).eq("holder", holder))
    .unique();
  const before = row ? BigInt(row.shares) : 0n;
  if (shares !== before) {
    const totals = await ctx.db
      .query("shareTotals")
      .withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", m.spoke).eq("reserveId", m.reserveId).eq("side", m.side))
      .unique();
    const holders = (shares > 0n ? 1 : 0) - (before > 0n ? 1 : 0);
    if (totals) await ctx.db.patch(totals._id, { shares: (BigInt(totals.shares) + shares - before).toString(10), holders: totals.holders + holders });
    else await ctx.db.insert("shareTotals", { chainId, spoke: m.spoke, reserveId: m.reserveId, side: m.side, shares: (shares - before).toString(10), holders });
  }
  if (shares === 0n) {
    if (row) await ctx.db.delete(row._id);
    return;
  }
  const next = { shares: shares.toString(10), rank: rankOf(shares), lastActivityAt };
  if (!row) await ctx.db.insert("reserveHolders", { chainId, spoke: m.spoke, reserveId: m.reserveId, side: m.side, holder, ...next });
  else if (row.shares !== next.shares || row.lastActivityAt !== lastActivityAt) await ctx.db.patch(row._id, next);
}

function balanceOf(ctx: MutationCtx, chainId: number, m: { spoke: string; reserveId: string; side: ShareSide; user: string }) {
  return ctx.db
    .query("shareBalances")
    .withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", m.spoke).eq("reserveId", m.reserveId).eq("side", m.side).eq("user", m.user))
    .unique();
}

/** The wallet behind an account proxy the AaveAdapter announced on this Spoke, else the user itself. */
async function holderOf(ctx: MutationCtx, chainId: number, spoke: string, user: string): Promise<string> {
  const account = await ctx.db.query("accounts").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("proxy", user)).unique();
  return tryNormalizeWallet(account?.wallet) ?? user;
}

/** Deletes the share rows above `throughBlock` of one chain and refolds the balances they moved (ingest/apply.ts `rewind`). */
export async function rewindShareRows(ctx: MutationCtx, chainId: number, throughBlock: string): Promise<void> {
  const later = (b: string) => BigInt(b) > BigInt(throughBlock);
  const touched = new Map<string, { spoke: string; reserveId: string; side: ShareSide; user: string }>();
  for (const row of await ctx.db.query("shareEvents").withIndex("by_chain_block", (q) => q.eq("chainId", chainId)).collect()) {
    if (!later(row.blockNumber)) continue;
    touched.set(holderKey(row), { spoke: row.spoke, reserveId: row.reserveId, side: row.side, user: row.user });
    await ctx.db.delete(row._id);
  }
  for (const m of touched.values()) {
    const balance = await balanceOf(ctx, chainId, m);
    const rest = (
      await ctx.db
        .query("shareEvents")
        .withIndex("by_holder", (q) => q.eq("chainId", chainId).eq("spoke", m.spoke).eq("reserveId", m.reserveId).eq("side", m.side).eq("user", m.user))
        .collect()
    ).sort(byLog);
    if (!balance) continue;
    if (rest.length === 0) await ctx.db.delete(balance._id);
    else {
      const last = rest.at(-1)!;
      await ctx.db.patch(balance._id, { shares: foldShares(rest).toString(10), lastActivityAt: Math.max(...rest.map((e) => e.at)), blockNumber: last.blockNumber });
    }
    await refreshHolder(ctx, chainId, m, balance.holder);
  }
}

const byLog = (x: Doc<"shareEvents">, y: Doc<"shareEvents">) => {
  const d = BigInt(x.blockNumber) - BigInt(y.blockNumber);
  return d !== 0n ? (d < 0n ? -1 : 1) : x.logIndex - y.logIndex;
};

// ---- Amounts ----

/** Supplied shares → assets at the Hub's added assets per added share (no Hub row: one share per asset). */
export function sharesToAddedAssets(shares: bigint, added: string | undefined, addedShares: string | undefined): bigint {
  const total = BigInt(addedShares ?? "0");
  return total > 0n ? (shares * BigInt(added ?? "0")) / total : shares;
}

/** Drawn shares → drawn assets at the Hub asset's drawn index (RAY). The risk premium is not included. */
export function sharesToDrawn(shares: bigint, drawnIndexRay: string | bigint): bigint {
  return (shares * BigInt(drawnIndexRay)) / RAY;
}

/** A base-unit amount priced at an 8-decimal USD price. */
export function usdOf(amount: bigint, decimals: number, priceUsd8: string | bigint): number {
  return (Number(amount) / 10 ** decimals) * (Number(BigInt(priceUsd8)) / 1e8);
}

/** A base-unit amount as a decimal string of whole tokens, without trailing zeros. */
export function tokenUnits(amount: bigint, decimals: number): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = decimals > 0 ? (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "") : "";
  return `${negative ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export interface HolderInput {
  readonly holder: string;
  /** Base units. */
  readonly amount: bigint;
  readonly lastActivityAt: number;
  readonly debtUsd?: number;
}

export interface HolderRow {
  readonly address: string;
  /** Share of the scope's total amount, in percent. */
  readonly sharePct: number;
  /** Whole tokens as a decimal string. */
  readonly amount: string;
  readonly amountUsd: number;
  /** ms. */
  readonly lastActivityAt: number;
  /** Loop only: collateral value over equity (collateral − debt); null elsewhere or without positive equity. */
  readonly leverage: number | null;
  /** Loop only: the account's debt value; null elsewhere. */
  readonly debtUsd: number | null;
}

export interface TopHolders {
  /** Holders with a positive amount. */
  readonly total: number;
  readonly decimals: number;
  /** Sum over every holder, whole tokens. */
  readonly totalAmount: string;
  readonly totalUsd: number;
  readonly rows: readonly HolderRow[];
}

/**
 * Groups the inputs by holder (amounts add up, the latest activity wins), drops non-positive amounts and returns the
 * page `offset..offset+limit` ranked by amount, each with its share of the total.
 */
export function rankHolders(
  inputs: readonly HolderInput[],
  o: { decimals: number; priceUsd8: string | bigint; limit: number; offset: number; leverage: boolean; totals?: { readonly holders: number; readonly amount: bigint } },
): TopHolders {
  const grouped = new Map<string, { amount: bigint; lastActivityAt: number; debtUsd: number }>();
  for (const x of inputs) {
    const g = grouped.get(x.holder) ?? { amount: 0n, lastActivityAt: 0, debtUsd: 0 };
    g.amount += x.amount;
    g.lastActivityAt = Math.max(g.lastActivityAt, x.lastActivityAt);
    g.debtUsd += x.debtUsd ?? 0;
    grouped.set(x.holder, g);
  }
  const ranked = [...grouped.entries()].filter(([, g]) => g.amount > 0n).sort(([a, x], [b, y]) => (y.amount > x.amount ? 1 : y.amount < x.amount ? -1 : a.localeCompare(b)));
  // `totals`: the inputs are only the largest holders, and the scope's stored totals say how many there are and what they hold.
  const total = o.totals?.amount ?? ranked.reduce((s, [, g]) => s + g.amount, 0n);
  const rows = ranked.slice(o.offset, o.offset + o.limit).map(([address, g]): HolderRow => {
    const amountUsd = usdOf(g.amount, o.decimals, o.priceUsd8);
    const equity = amountUsd - g.debtUsd;
    return {
      address,
      sharePct: total > 0n ? Number((g.amount * 1_000_000n) / total) / 10_000 : 0,
      amount: tokenUnits(g.amount, o.decimals),
      amountUsd,
      lastActivityAt: g.lastActivityAt,
      leverage: o.leverage ? (equity > 0 ? amountUsd / equity : null) : null,
      debtUsd: o.leverage ? g.debtUsd : null,
    };
  });
  return { total: o.totals?.holders ?? ranked.length, decimals: o.decimals, totalAmount: tokenUnits(total, o.decimals), totalUsd: usdOf(total, o.decimals, o.priceUsd8), rows };
}

export interface LoopHolderInput {
  readonly holder: string;
  readonly collateralUsd: number;
  readonly debtUsd: number;
  readonly lastActivityAt: number;
}

const usdUnits = (usd: number) => usd.toFixed(2);

/**
 * The Loop ranking over a pool's band markets: accounts grouped by wallet (collateral and debt add up, the latest
 * activity wins), ranked by collateral value, each with its share of the total and its leverage (collateral over
 * equity). The bands' vault tokens differ, so `amount` and `totalAmount` are USD with 2 decimals.
 */
export function rankLoopers(inputs: readonly LoopHolderInput[], o: { limit: number; offset: number; totals?: { readonly holders: number; readonly usd: number } }): TopHolders {
  const grouped = new Map<string, { usd: number; debtUsd: number; lastActivityAt: number }>();
  for (const x of inputs) {
    const g = grouped.get(x.holder) ?? { usd: 0, debtUsd: 0, lastActivityAt: 0 };
    g.usd += x.collateralUsd;
    g.debtUsd += x.debtUsd;
    g.lastActivityAt = Math.max(g.lastActivityAt, x.lastActivityAt);
    grouped.set(x.holder, g);
  }
  const ranked = [...grouped.entries()].filter(([, g]) => g.usd > 0).sort(([a, x], [b, y]) => y.usd - x.usd || a.localeCompare(b));
  const total = o.totals?.usd ?? ranked.reduce((s, [, g]) => s + g.usd, 0);
  const rows = ranked.slice(o.offset, o.offset + o.limit).map(([address, g]): HolderRow => {
    const equity = g.usd - g.debtUsd;
    return {
      address,
      sharePct: total > 0 ? Math.floor((g.usd / total) * 1_000_000) / 10_000 : 0,
      amount: usdUnits(g.usd),
      amountUsd: g.usd,
      lastActivityAt: g.lastActivityAt,
      leverage: equity > 0 ? g.usd / equity : null,
      debtUsd: g.debtUsd,
    };
  });
  return { total: o.totals?.holders ?? ranked.length, decimals: 2, totalAmount: usdUnits(total), totalUsd: total, rows };
}
