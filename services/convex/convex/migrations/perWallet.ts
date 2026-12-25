// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import { internalMutation, type MutationCtx } from "../_generated/server";
import type { IngestedLog } from "../lib/activity.ts";
import { tryNormalizeWallet } from "../lib/wallet.ts";
import { recordWalletActivity } from "../lib/walletActivity.ts";

const DEFAULT_PAGE = 200;
const MAX_PAGE = 500;

const pageArgs = {
  cursor: v.optional(v.union(v.string(), v.null())),
  numItems: v.optional(v.number()),
  chain: v.optional(v.boolean()),
};

export interface BackfillPage {
  readonly updated: number;
  readonly isDone: boolean;
  readonly continueCursor: string;
}

const pageSize = (n: number | undefined) => Math.min(MAX_PAGE, Math.max(1, Math.floor(n ?? DEFAULT_PAGE)));

async function walletOfProxy(ctx: MutationCtx, chainId: number, proxy: string, spoke?: string): Promise<string | null> {
  const account = spoke
    ? await ctx.db.query("accounts").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("proxy", proxy)).unique()
    : await ctx.db.query("accounts").withIndex("by_proxy", (q) => q.eq("chainId", chainId).eq("proxy", proxy)).first();
  return tryNormalizeWallet(account?.wallet);
}

async function walletOfPosition(ctx: MutationCtx, chainId: number, lpVault: string, positionKey: string): Promise<string | null> {
  const rows = await ctx.db
    .query("positionEvents")
    .withIndex("by_position", (q) => q.eq("chainId", chainId).eq("lpVault", lpVault).eq("positionKey", positionKey))
    .take(MAX_PAGE);
  const named = rows.find((r) => tryNormalizeWallet(r.wallet));
  if (named) return tryNormalizeWallet(named.wallet);
  const pledged = rows.find((r) => r.account);
  return pledged?.account ? walletOfProxy(ctx, chainId, pledged.account) : null;
}

export const accountDebtEvents = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }): Promise<BackfillPage> => {
    const page = await ctx.db.query("accountDebtEvents").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    let updated = 0;
    for (const row of page.page) {
      if (row.wallet) continue;
      const wallet = await walletOfProxy(ctx, row.chainId, row.proxy, row.spoke);
      if (wallet) {
        await ctx.db.patch(row._id, { wallet });
        updated++;
      }
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.perWallet.accountDebtEvents, { cursor: page.continueCursor, numItems, chain });
    return { updated, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

export const positionEvents = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }): Promise<BackfillPage> => {
    const page = await ctx.db.query("positionEvents").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    let updated = 0;
    for (const row of page.page) {
      if (row.wallet) continue;
      const wallet = await walletOfPosition(ctx, row.chainId, row.lpVault, row.positionKey);
      if (wallet) {
        await ctx.db.patch(row._id, { wallet });
        updated++;
      }
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.perWallet.positionEvents, { cursor: page.continueCursor, numItems, chain });
    return { updated, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** Fills `wallet` on loopExecutions from the position's rows on any of the chain's LPVaults (run after `positionEvents`). */
export const loopExecutions = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }): Promise<BackfillPage> => {
    const page = await ctx.db.query("loopExecutions").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    const vaults = new Map<number, string[]>();
    const vaultsOf = async (chainId: number): Promise<string[]> => {
      const known = vaults.get(chainId);
      if (known) return known;
      const dep: Doc<"deployments"> | null = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
      const list = [...new Set((dep?.integrations ?? []).map((i) => i.lpVault))];
      vaults.set(chainId, list);
      return list;
    };
    let updated = 0;
    for (const row of page.page) {
      if (row.wallet) continue;
      let wallet: string | null = null;
      for (const lpVault of await vaultsOf(row.chainId)) {
        wallet = await walletOfPosition(ctx, row.chainId, lpVault, row.positionKey);
        if (wallet) break;
      }
      if (wallet) {
        await ctx.db.patch(row._id, { wallet });
        updated++;
      }
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.perWallet.loopExecutions, { cursor: page.continueCursor, numItems, chain });
    return { updated, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

export const positions = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }): Promise<BackfillPage> => {
    const page = await ctx.db.query("positions").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    let updated = 0;
    for (const row of page.page) {
      if (row.wallet) continue;
      const wallet = await walletOfProxy(ctx, row.chainId, row.proxy, row.spoke);
      if (wallet) {
        await ctx.db.patch(row._id, { wallet });
        updated++;
      }
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.perWallet.positions, { cursor: page.continueCursor, numItems, chain });
    return { updated, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

/** Fills `wallet` on Ask AI turns whose owner subject is a wallet (a signed-in session); guest turns stay without one. */
export const askAITurns = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }): Promise<BackfillPage> => {
    const page = await ctx.db.query("askAITurns").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    let updated = 0;
    for (const row of page.page) {
      if (row.wallet) continue;
      const wallet = tryNormalizeWallet(row.ownerSubject);
      if (wallet) {
        await ctx.db.patch(row._id, { wallet });
        updated++;
      }
    }
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.perWallet.askAITurns, { cursor: page.continueCursor, numItems, chain });
    return { updated, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});

export const walletActivity = internalMutation({
  args: pageArgs,
  handler: async (ctx, { cursor, numItems, chain }): Promise<BackfillPage> => {
    const page = await ctx.db.query("ingestedLogs").paginate({ cursor: cursor ?? null, numItems: pageSize(numItems) });
    const updated = await recordWalletActivity(ctx, page.page as unknown as IngestedLog[]);
    if (chain && !page.isDone) await ctx.scheduler.runAfter(0, internal.migrations.perWallet.walletActivity, { cursor: page.continueCursor, numItems, chain });
    return { updated, isDone: page.isDone, continueCursor: page.continueCursor };
  },
});
