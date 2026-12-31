// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Writes the `walletActivity` rows of newly imported logs: one row per log a dashboard page shows, or one row per loop
// transaction (its LoopExecutor event stands for its AaveAdapter steps). The row carries everything the feed shows,
// valued at import time, so `wallet.activity.listForWallet` reads only this table and never the market world.

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { loadValues } from "../model.ts";
import { LOOP_EVENT_KINDS, LOOP_STEP_KINDS, type WalletActivityRow, loopActivityRow, walletActivityRow } from "../wallet/activity.ts";
import type { IngestedLog } from "./activity.ts";

export type WalletActivityDoc = Omit<Doc<"walletActivity">, "_id" | "_creationTime">;

export function activityDoc(wallet: string, key: string, at: number, row: WalletActivityRow): WalletActivityDoc {
  const { id: _id, at: _at, source: _source, chainId, txHash, kind, page, ...shown } = row;
  return { wallet, chainId, key, txHash: txHash ?? "", at, kind, ...shown, ...(page ? { page } : {}) };
}

export function activityRowOf(d: Doc<"walletActivity">): WalletActivityRow {
  const { _id, _creationTime, wallet: _wallet, key, at, kind, ...shown } = d;
  return { ...shown, id: key, at: new Date(at).toISOString(), kind: kind as WalletActivityRow["kind"], source: "seed" };
}

/**
 * The CDP Spoke's own event of an action the AaveAdapter (or the LiquidationModule) runs for a wallet's account, and
 * that action's event, which names the market and is its one row. The Spoke's copy named the same borrow, repay or
 * liquidation a second time, as an asset-page row of the same transaction (Activity left it out; Ask AI and the weekly
 * counts read both).
 */
const SPOKE_COPY_OF: Readonly<Record<string, string>> = {
  "AaveSpoke.Borrow": "AaveAdapter.Borrowed",
  "AaveSpoke.Repay": "AaveAdapter.Repaid",
  "AaveSpoke.LiquidationCall": "LiquidationModule.Liquidated",
};

export async function recordWalletActivity(ctx: MutationCtx, logs: readonly IngestedLog[]): Promise<number> {
  const mine = logs.filter((l) => l.wallet);
  if (mine.length === 0) return 0;
  const w = await loadValues(ctx);
  const explorers = new Map((await ctx.db.query("deployments").collect()).map((d) => [d.chainId, d.explorerUrl]));
  const explorerOf = (c: number) => explorers.get(c);
  const loopOf = new Map<string, { loop: IngestedLog; step: IngestedLog } | null>();
  // A transaction's stored logs, read once: a page's own logs are stored before its rows are written.
  const logsOf = new Map<string, Promise<readonly IngestedLog[]>>();
  const txLogsOf = (tx: string) => {
    const known = logsOf.get(tx) ?? (ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.gte("key", `${tx}:`).lt("key", `${tx};`)).collect() as unknown as Promise<readonly IngestedLog[]>);
    logsOf.set(tx, known);
    return known;
  };
  let written = 0;
  for (const log of mine) {
    let key = log.key;
    let at = log.at;
    let row: WalletActivityRow | null = null;
    const action = SPOKE_COPY_OF[log.kind];
    if (action && (await txLogsOf(`${log.chainId}:${log.txHash}`)).some((l) => l.kind === action && l.wallet === log.wallet)) continue;
    if (LOOP_STEP_KINDS.has(log.kind)) {
      const tx = `${log.chainId}:${log.txHash}`;
      if (!loopOf.has(tx)) {
        const txLogs = await txLogsOf(tx);
        const loop = txLogs.find((l) => LOOP_EVENT_KINDS.has(l.kind)) as unknown as IngestedLog | undefined;
        const step = txLogs.find((l) => LOOP_STEP_KINDS.has(l.kind) && l.wallet && l.marketKey) as unknown as IngestedLog | undefined;
        loopOf.set(tx, loop ? { loop, step: step ?? log } : null);
      }
      const found = loopOf.get(tx);
      if (found) {
        key = found.loop.key;
        at = found.loop.at;
        row = loopActivityRow(w, found.loop, found.step, explorerOf);
      }
    }
    if (key === log.key) row = walletActivityRow(w, log, explorerOf);
    if (!row) continue;
    if (await ctx.db.query("walletActivity").withIndex("by_key", (q) => q.eq("key", key)).unique()) continue;
    await ctx.db.insert("walletActivity", activityDoc(log.wallet!, key, at, row));
    written++;
  }
  return written;
}
