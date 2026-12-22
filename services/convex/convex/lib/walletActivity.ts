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

/** The stored form of a feed row. */
export function activityDoc(wallet: string, key: string, at: number, row: WalletActivityRow): WalletActivityDoc {
  const { id: _id, at: _at, source: _source, chainId, txHash, kind, page, ...shown } = row;
  return { wallet, chainId, key, txHash: txHash ?? "", at, kind, ...shown, ...(page ? { page } : {}) };
}

/** The feed row of a stored activity row. */
export function activityRowOf(d: Doc<"walletActivity">): WalletActivityRow {
  const { _id, _creationTime, wallet: _wallet, key, at, kind, ...shown } = d;
  return { ...shown, id: key, at: new Date(at).toISOString(), kind: kind as WalletActivityRow["kind"], source: "seed" };
}

/** Writes the activity rows of `logs` that name a wallet; a row already stored is left as it is. Returns how many were written. */
export async function recordWalletActivity(ctx: MutationCtx, logs: readonly IngestedLog[]): Promise<number> {
  const mine = logs.filter((l) => l.wallet);
  if (mine.length === 0) return 0;
  const w = await loadValues(ctx);
  const explorers = new Map((await ctx.db.query("deployments").collect()).map((d) => [d.chainId, d.explorerUrl]));
  const explorerOf = (c: number) => explorers.get(c);
  const loopOf = new Map<string, { loop: IngestedLog; step: IngestedLog } | null>();
  let written = 0;
  for (const log of mine) {
    let key = log.key;
    let at = log.at;
    let row: WalletActivityRow | null = null;
    if (LOOP_STEP_KINDS.has(log.kind)) {
      const tx = `${log.chainId}:${log.txHash}`;
      if (!loopOf.has(tx)) {
        const txLogs = await ctx.db.query("ingestedLogs").withIndex("by_key", (q) => q.gte("key", `${tx}:`).lt("key", `${tx};`)).collect();
        const loop = txLogs.find((l) => LOOP_EVENT_KINDS.has(l.kind)) as unknown as IngestedLog | undefined;
        // The step that names the market: every borrow, repay and pledge does, a removal only once its position is known.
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
