// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A wallet's recent activity for the dashboard (`wallet.activity.listForWallet`): the logs of the last 30 days that
// name the wallet or one of its proxies (the import writes the owning wallet on each), newest first, one row per
// event with the page it belongs to and an explorer link. Older activity comes from `wallet/history:older`, whose rows
// (`olderActivityRow`) carry the token amount and no USD value.
// A loop, deleverage or close is one router transaction whose steps emit several AaveAdapter events (a `Borrowed` per
// step, `Repaid` refunds); the LoopExecutor's own `LoopExecuted` / `UnwindExecuted` event of that transaction stands
// for them all, as one row with the transaction's totals (`loopActivityRow`).
// Activity is public chain data, so the query needs no sign-in.

import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "../_generated/server";
import { type IngestedLog, feedRow } from "../lib/activity.ts";
import { explorerLinks } from "../lib/explorer.ts";
import { chainMarketKey, compactUsd, shortHash, shortWallet } from "../lib/format.ts";
import type { DetailTxKind, DetailTxRow, PageScope } from "../lib/uiTypes.ts";
import { pricing } from "../markets.ts";
import { type World, loadWorld } from "../model.ts";

export interface WalletActivityRow extends Omit<DetailTxRow, "kind"> {
  /** A feed kind, or a whole loop transaction: `loop`, `deleverage` or `close`. */
  readonly kind: DetailTxKind | "loop" | "deleverage";
  readonly chainId: number;
  /** The detail page the event belongs to, when that page exists. */
  readonly page?: { readonly scope: PageScope; readonly slug: string };
}

const MAX = 100;

/** The page a log belongs to: the pool page for market events, the Borrow asset page, else the Lend page. */
export function pageOf(w: World, log: IngestedLog): { scope: PageScope; slug: string } | null {
  if (log.marketKey) {
    const m = w.markets.find((x) => chainMarketKey(x) === log.marketKey);
    if (m) return { scope: "pool", slug: m.slug };
  }
  if (log.spokeReserveKey) {
    const r = w.reserves.find((x) => `${x.chainId}:${x.spoke}:${x.reserveId}` === log.spokeReserveKey);
    if (r) return { scope: "asset", slug: r.slug };
  }
  if (log.hubAssetKey) {
    const a = w.assetsByKey.get(log.hubAssetKey);
    if (a) return { scope: "lend", slug: a.slug };
  }
  return null;
}

/** One dashboard row, or null for an event no page shows (configuration, proxy creation). */
export function walletActivityRow(w: World, log: IngestedLog, explorerOf: (chainId: number) => string | undefined): WalletActivityRow | null {
  const price = (l: IngestedLog, t: "asset" | "collateral") => pricing(w, l, t);
  const row = feedRow(log, "pool", price) ?? feedRow(log, "asset", price) ?? feedRow(log, "lend", price);
  if (!row) return null;
  const page = pageOf(w, log);
  const href = explorerLinks(explorerOf(log.chainId))?.tx(log.txHash);
  const tokenAmountLabel = row.tokenAmountLabel && row.tokenSymbol ? `${row.tokenAmountLabel} ${row.tokenSymbol}` : row.tokenAmountLabel;
  return { ...row, ...(tokenAmountLabel ? { tokenAmountLabel } : {}), chainId: log.chainId, txHash: log.txHash, ...(href ? { href } : {}), ...(page ? { page } : {}) };
}

/** The LoopExecutor events (contracts/src/interfaces/ILoopExecutor.sol) that sum up a loop, deleverage or close. */
export const LOOP_EVENT_KINDS: ReadonlySet<string> = new Set(["LoopExecutor.LoopExecuted", "LoopExecutor.UnwindExecuted"]);
/** The AaveAdapter events a loop transaction's steps emit, which its LoopExecutor event replaces in the feed. */
export const LOOP_STEP_KINDS: ReadonlySet<string> = new Set(["AaveAdapter.Borrowed", "AaveAdapter.Repaid", "AaveAdapter.Pledged"]);

/**
 * The one row of a loop transaction: `loop` with the total borrowed over its steps, or `deleverage` / `close` with the
 * total repaid. `step` is one of the transaction's AaveAdapter events, which names the market (the executor is a hook
 * and its event carries no integration). Null when `loop` is not a LoopExecutor event.
 */
export function loopActivityRow(w: World, loop: IngestedLog, step: IngestedLog, explorerOf: (chainId: number) => string | undefined): WalletActivityRow | null {
  if (!LOOP_EVENT_KINDS.has(loop.kind)) return null;
  const totals = (loop.args.totals ?? {}) as Readonly<Record<string, unknown>>;
  const isLoop = loop.kind === "LoopExecutor.LoopExecuted";
  const kind = isLoop ? "loop" : totals.closed === true || totals.closed === "true" ? "close" : "deleverage";
  const units = BigInt(String((isLoop ? totals.borrowed : totals.repaid) ?? "0"));
  const priced = pricing(w, { ...step, args: { reserveId: loop.args.reserveId } }, "asset");
  const amountUsd = priced ? Number((units * priced.priceUsd8) / 10n ** BigInt(priced.decimals)) / 1e8 : undefined;
  const tokens = priced ? (Number(units) / 10 ** priced.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 }) : undefined;
  const page = pageOf(w, step);
  const href = explorerLinks(explorerOf(loop.chainId))?.tx(loop.txHash);
  const wallet = step.wallet ?? (typeof loop.args.wallet === "string" ? loop.args.wallet.toLowerCase() : undefined);
  return {
    id: loop.key,
    at: new Date(loop.at).toISOString(),
    kind,
    amountLabel: amountUsd === undefined ? "—" : compactUsd(amountUsd),
    ...(amountUsd === undefined ? {} : { amountUsd }),
    ...(tokens === undefined || !priced ? {} : { tokenAmountLabel: `${tokens} ${priced.symbol}`, tokenSymbol: priced.symbol }),
    walletLabel: wallet ? shortWallet(wallet) : "—",
    txHashShort: shortHash(loop.txHash),
    source: "seed",
    chainId: loop.chainId,
    txHash: loop.txHash,
    ...(href ? { href } : {}),
    ...(page ? { page } : {}),
  };
}

/**
 * The dashboard row of an event older than Convex's window (`wallet/history:older`): the token amount without a USD
 * value, since only today's prices are known; the caller sets `at` from the block's time.
 */
export function olderActivityRow(w: World, log: IngestedLog, explorerOf: (chainId: number) => string | undefined): WalletActivityRow | null {
  const row = walletActivityRow(w, log, explorerOf);
  if (!row) return null;
  const { amountUsd, ...rest } = row;
  void amountUsd;
  return { ...rest, amountLabel: "—" };
}

/**
 * One page of the wallet's logs in Convex's index order (exact cursor, no skipped or repeated log); events no page
 * shows are dropped, so a page may hold fewer rows than `numItems`. Pass `continueCursor` back until `isDone`.
 */
export const listForWallet = query({
  args: { wallet: v.string(), chainId: v.optional(v.number()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { wallet, chainId, paginationOpts }) => {
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet)) throw new Error("wallet is a 20-byte address");
    const numItems = Math.min(Math.max(Math.floor(paginationOpts.numItems), 1), MAX);
    const w = await loadWorld(ctx);
    const explorers = new Map((await ctx.db.query("deployments").collect()).map((d) => [d.chainId, d.explorerUrl]));
    const page = await ctx.db
      .query("ingestedLogs")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet.toLowerCase()))
      .order("desc")
      .paginate({ ...paginationOpts, numItems });
    const explorerOf = (c: number) => explorers.get(c);
    // The LoopExecutor event of each transaction with AaveAdapter step events, read by the log key prefix
    // `chainId:txHash:` (the executor's event names no market, so it is not filed under the wallet).
    const loopOf = new Map<string, IngestedLog | null>();
    const loopLogOf = async (log: IngestedLog) => {
      const tx = `${log.chainId}:${log.txHash}`;
      if (!loopOf.has(tx)) {
        const logs = await ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.gte("key", `${tx}:`).lt("key", `${tx};`)).collect();
        loopOf.set(tx, (logs.find((l) => LOOP_EVENT_KINDS.has(l.kind)) as unknown as IngestedLog | undefined) ?? null);
      }
      return loopOf.get(tx)!;
    };
    const rows: WalletActivityRow[] = [];
    const loopsShown = new Set<string>();
    for (const doc of page.page) {
      const log = doc as unknown as IngestedLog;
      if (chainId !== undefined && log.chainId !== chainId) continue;
      // A loop transaction's step events read as its one LoopExecutor row (once, at its first step on this page).
      if (LOOP_STEP_KINDS.has(log.kind)) {
        const loop = await loopLogOf(log);
        if (loop) {
          if (!loopsShown.has(loop.key)) {
            loopsShown.add(loop.key);
            const r = loopActivityRow(w, loop, log, explorerOf);
            if (r) rows.push(r);
          }
          continue;
        }
      }
      const r = walletActivityRow(w, log, explorerOf);
      if (r) rows.push(r);
    }
    return { page: rows, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});
