// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Transaction progress (README, "Transaction progress"; states in lib/intents.ts). The signed-in wallet records the
// hash of a transaction it just submitted; a tracker per chain reads each open intent's receipt over Convex's own RPC
// and moves it, so progress survives a page reload or another device. Convex stores no target, amount or calldata.
// The tracker runs about once a block only while the chain has open intents: a submit schedules it, each run schedules
// the next while intents stay open, and a cron every 5 minutes restarts a chain whose run was lost.

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { type ActionCtx, type MutationCtx, type QueryCtx, internalAction, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { chainSchedule } from "./lib/cronChains.ts";
import { codedError } from "./codedError";
import { INTENT_KINDS, type IntentState, type IntentStatus, isFinal, nextIntentState } from "./lib/intents.ts";
import { explorerLinks } from "./lib/explorer.ts";
import { awardFeePoints, feeTransfers, type ReceiptLog } from "./lib/feePoints.ts";
import { FEE_ACTIONS } from "./lib/fees.ts";
import { awardQuestForIntent } from "./lib/rewards.ts";
import { intentNotice, notify } from "./lib/notifications.ts";
import { rpcClient } from "./lib/rpc.ts";
import { consumeWriteBudget } from "./writeRateLimit";
import { requireWalletSession } from "./walletAuth";

const TX_HASH = /^0x[0-9a-f]{64}$/;
/** Open intents read per tracker run and chain; the rest wait for the next run. */
const TRACK_BATCH = 50;
const MAX_OBSERVATIONS = 32;
const RUN_RECOVERY_MS = 60_000;

/** Records only the fields needed to explain a change in transaction status. */
function observation(state: Pick<IntentState, "status" | "blockNumber" | "finalizedAt">, at: number) {
  return {
    status: state.status, at,
    ...(state.blockNumber ? { blockNumber: state.blockNumber } : {}),
    ...(state.finalizedAt !== undefined ? { finalizedAt: state.finalizedAt } : {}),
  };
}

/** A scheduled tracker run that has not scheduled the next after this long is taken as lost and scheduled again. */
export const TRACKER_LOST_MS = 5 * 60_000;

const trackerOf = (ctx: MutationCtx, chainId: number) => ctx.db.query("intentTrackers").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
const hasOpen = async (ctx: MutationCtx, chainId: number) =>
  (await ctx.db.query("intents").withIndex("by_open", (q) => q.eq("chainId", chainId).eq("open", true)).first()) !== null;

/** Unchecked work gets a short delay. Already checked intents stay on the chain's polling interval. */
async function scheduleRun(ctx: MutationCtx, chainId: number, row: Doc<"intentTrackers"> | null, backlog = false) {
  const interval = chainSchedule(chainId).intentSeconds;
  const delay = backlog ? 1 : interval;
  const run = Math.max(Date.now(), (row?.run ?? 0) + 1);
  await ctx.scheduler.runAfter(delay * 1_000, internal.intents.track, { chainId, run });
  const recovery = await ctx.scheduler.runAfter(delay * 1_000 + RUN_RECOVERY_MS, internal.intents.recover, { chainId, run });
  if (row) await ctx.db.patch(row._id, { run, recovery });
  else await ctx.db.insert("intentTrackers", { chainId, run, recovery });
}

/** Starts the chain's tracker unless a run is already scheduled and not lost. */
export async function wakeTracker(ctx: MutationCtx, chainId: number): Promise<void> {
  const row = await trackerOf(ctx, chainId);
  if (row && Date.now() - row.run < TRACKER_LOST_MS) return;
  await scheduleRun(ctx, chainId, row, true);
}

const pageArg = v.optional(v.object({ scope: v.union(v.literal("lend"), v.literal("asset"), v.literal("pool")), slug: v.string() }));

export const submit = mutation({
  args: { wallet: v.string(), chainId: v.number(), txHash: v.string(), kind: v.string(), page: pageArg },
  handler: async (ctx, { wallet, chainId, txHash, kind, page }) => {
    const w = await requireWalletSession(ctx, wallet);
    const hash = txHash.toLowerCase();
    if (!TX_HASH.test(hash)) throw codedError("INVALID_INTENT: txHash is a 32-byte hash");
    if (!(INTENT_KINDS as readonly string[]).includes(kind)) throw codedError("INVALID_INTENT: unknown kind");
    if (page && (page.slug.length === 0 || page.slug.length > 96)) throw codedError("INVALID_INTENT: page slug");
    if (!(await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique())) throw codedError("INVALID_INTENT: chain not served");
    const existing = await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", w).eq("chainId", chainId).eq("txHash", hash)).unique();
    if (existing) {
      return { id: existing._id, status: existing.status };
    }
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const now = Date.now();
    const id = await ctx.db.insert("intents", { wallet: w, chainId, txHash: hash, kind, ...(page ? { page } : {}), status: "pending", submittedAt: now, open: true, checkedAt: 0, updatedAt: now });
    await wakeTracker(ctx, chainId);
    return { id, status: "pending" as const };
  },
});

/** The signed-in wallet's latest intents, newest first, each with its explorer link. */
export const listForWallet = query({
  args: { wallet: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { wallet, limit }) => {
    const w = await requireWalletSession(ctx, wallet);
    const rows = await ctx.db
      .query("intents")
      .withIndex("by_wallet", (q) => q.eq("wallet", w))
      .order("desc")
      .take(Math.min(Math.max(Math.floor(limit ?? 20), 1), 100));
    const explorers = new Map((await ctx.db.query("deployments").collect()).map((d) => [d.chainId, explorerLinks(d.explorerUrl)]));
    return Promise.all(rows.map(async (r) => {
      const href = explorers.get(r.chainId)?.tx(r.txHash);
      // The finalized event is already in the activity feed. Reflect it immediately,
      // while the receipt tracker independently handles fee attribution and its audit trail.
      const event = r.status === "indexed" ? null : await indexedEvent(ctx, r.chainId, r.txHash, w);
      const status = event ? "indexed" : r.status;
      const blockNumber = event?.blockNumber ?? r.blockNumber;
      return {
        chainId: r.chainId,
        txHash: r.txHash,
        kind: r.kind,
        ...(r.page ? { page: r.page } : {}),
        status,
        final: isFinal(status, r.finalizedAt),
        submittedAt: r.submittedAt,
        ...(blockNumber ? { blockNumber } : {}),
        ...(href ? { href } : {}),
        updatedAt: Math.max(r.updatedAt, event?._creationTime ?? 0),
      };
    }));
  },
});

export const open = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const rows = await ctx.db.query("intents").withIndex("by_open", (q) => q.eq("chainId", chainId).eq("open", true)).order("asc").take(TRACK_BATCH);
    return Promise.all(rows.map(async (row) => ({ ...row, indexed: (await indexedEvent(ctx, chainId, row.txHash, row.wallet)) !== null })));
  },
});

/** Returns a wallet's recorded transitions for one submitted transaction. */
export const auditTrail = query({
  args: { wallet: v.string(), chainId: v.number(), txHash: v.string() },
  handler: async (ctx, { wallet, chainId, txHash }) => {
    const owner = await requireWalletSession(ctx, wallet);
    const hash = txHash.toLowerCase();
    if (!TX_HASH.test(hash)) return null;
    const row = await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", owner).eq("chainId", chainId).eq("txHash", hash)).unique();
    if (!row || row.wallet !== owner) return null;
    return row.observations ?? [observation(row, row.updatedAt)];
  },
});

function indexedEvent(ctx: QueryCtx, chainId: number, txHash: string, wallet: string) {
  return ctx.db.query("ingestedLogs").withIndex("by_wallet_tx", (q) =>
    q.eq("wallet", wallet.toLowerCase()).eq("chainId", chainId).eq("txHash", txHash),
  ).first();
}

export const apply = internalMutation({
  args: {
    id: v.id("intents"),
    expected: v.string(),
    expectedCheckedAt: v.optional(v.number()),
    /** Whether the run read a full batch: only then does the check time order which intents the next run reads. */
    fullBatch: v.optional(v.boolean()),
    /** Null when the observation changed nothing: only the check time moves. */
    next: v.union(v.null(), v.object({ status: v.string(), blockNumber: v.optional(v.string()), blockHash: v.optional(v.string()), finalizedAt: v.optional(v.number()) })),
  },
  handler: async (ctx, { id, expected, expectedCheckedAt, fullBatch, next }) => {
    const row = await ctx.db.get(id);
    // Another run moved it first: its observation is as new as this one.
    if (!row || row.status !== expected || (expectedCheckedAt !== undefined && row.checkedAt !== expectedCheckedAt)) return;
    const now = Date.now();
    if (next === null) {
      // An unchanged intent is rewritten only on its first check (so a new one no longer reads as a backlog) or when the
      // open intents fill a batch; otherwise every block would rerun the wallet's transaction subscriptions for nothing.
      if (row.checkedAt === 0 || fullBatch !== false) await ctx.db.patch(id, { checkedAt: now });
      return;
    }
    const status = next.status as IntentStatus;
    const { _id, _creationTime, blockNumber: _b, blockHash: _h, finalizedAt: _f, ...rest } = row;
    const history = row.observations ?? [observation(row, row.updatedAt)];
    const observations = [...history, observation({ ...next, status }, now)].slice(-MAX_OBSERVATIONS);
    await ctx.db.replace(id, { ...rest, ...next, status, observations, open: !isFinal(status, next.finalizedAt), checkedAt: now, updatedAt: now });
    // A move into confirmed (or indexed), failed or dropped notifies the wallet once per outcome.
    if (status !== row.status) {
      const notice = intentNotice(row, status);
      if (notice) await notify(ctx, notice);
    }
    // Finalized protocol logs award quests and activate referrals in ingest/apply.
    // A client-supplied action label is never evidence of a protocol action.
  },
});


/**
 * Awards fee points for a confirmed transaction: the ERC-20 transfers from the wallet to the ParameterStore's
 * `feeRecipient` in its receipt, priced by Convex (lib/feePoints.ts). Internal: only the tracker calls it, with logs it
 * read itself, so a client never sets an amount.
 */
export const awardFee = internalMutation({
  args: { wallet: v.string(), chainId: v.number(), txHash: v.string(), transfers: v.array(v.object({ token: v.string(), amount: v.string() })) },
  handler: async (ctx, { wallet, chainId, txHash, transfers }) => awardFeePoints(ctx, { wallet, chainId, txHash, transfers, at: Date.now() }),
});

/** Completes the quest of a confirmed app transaction (a first borrow, repay, deposit or pledge), once per wallet (B1v). */
export const awardQuest = internalMutation({
  args: { wallet: v.string(), kind: v.string() },
  handler: async (ctx, { wallet, kind }) => awardQuestForIntent(ctx, wallet, kind, Date.now()),
});

/**
 * One tracker run for a chain: reads the receipt, the canonical hash of the stored block and finality per open intent.
 * `run` is the token the run was scheduled with; however the run ends, `afterTrack` then schedules the next one while
 * the chain still has open intents.
 */
export const track = internalAction({
  args: { chainId: v.number(), run: v.optional(v.number()) },
  handler: async (ctx, { chainId, run }) => {
    let completed = false;
    try {
      await trackOnce(ctx, chainId);
      completed = true;
    } finally {
      await ctx.runMutation(internal.intents.afterTrack, { chainId, completed, ...(run !== undefined ? { run } : {}) });
    }
  },
});

/** After a run: the next run about one block later while the chain has open intents, else the chain's tracker stops. */
export const afterTrack = internalMutation({
  args: { chainId: v.number(), run: v.optional(v.number()), completed: v.optional(v.boolean()) },
  handler: async (ctx, { chainId, run, completed }) => {
    const row = await trackerOf(ctx, chainId);
    // A newer run holds the chain (this one was taken as lost), or none was scheduled: nothing to schedule from here.
    if (!row || row.run !== run) return;
    if (row.recovery) await ctx.scheduler.cancel(row.recovery);
    const next = await ctx.db.query("intents").withIndex("by_open", (q) => q.eq("chainId", chainId).eq("open", true)).first();
    if (next) await scheduleRun(ctx, chainId, row, completed === true && next.checkedAt === 0);
    else await ctx.db.delete(row._id);
  },
});

/** Recovers from an action that terminated before it could schedule the next run. */
export const recover = internalMutation({
  args: { chainId: v.number(), run: v.number() },
  handler: async (ctx, { chainId, run }) => {
    const row = await trackerOf(ctx, chainId);
    if (!row || row.run !== run) return;
    if (await hasOpen(ctx, chainId)) await scheduleRun(ctx, chainId, row, true);
    else await ctx.db.delete(row._id);
  },
});

/** Every 5 minutes: a chain with open intents and no live tracker run gets one (a run lost to a crash or a deploy). */
export const wake = internalMutation({
  args: {},
  handler: async (ctx) => {
    for (const d of await ctx.db.query("deployments").collect()) {
      if (await hasOpen(ctx, d.chainId)) await wakeTracker(ctx, d.chainId);
    }
  },
});

async function trackOnce(ctx: ActionCtx, chainId: number): Promise<void> {
  const intents = await ctx.runQuery(internal.intents.open, { chainId });
  if (intents.length === 0) return;
  const client = rpcClient(chainId);
  const finalized = await client.getBlock({ blockTag: "finalized" }).then((b) => b.number.toString(), () => null);
  const feeRecipient = (await ctx.runQuery(internal.ingest.apply.state, { chainId })).deployment?.feeRecipient ?? null;
  // `open` bounds this batch to TRACK_BATCH; slow receipts must not block other wallets.
  const results = await Promise.allSettled(intents.map(async (i) => {
    let logs: readonly ReceiptLog[] = [];
    let sender: string | undefined;
    const receipt = await client.getTransactionReceipt({ hash: i.txHash as `0x${string}` }).then(
      (r) => {
        logs = r.logs;
        sender = r.from.toLowerCase();
        return { success: r.status === "success", blockNumber: r.blockNumber.toString(), blockHash: r.blockHash.toLowerCase() };
      },
      () => null,
    );
    const canonicalHash = i.blockNumber ? await client.getBlock({ blockNumber: BigInt(i.blockNumber) }).then((b) => b.hash?.toLowerCase() ?? null, () => null) : null;
    const indexed = i.indexed;
    const state: IntentState = { status: i.status, submittedAt: i.submittedAt, ...(i.blockNumber ? { blockNumber: i.blockNumber } : {}), ...(i.blockHash ? { blockHash: i.blockHash } : {}), ...(i.finalizedAt !== undefined ? { finalizedAt: i.finalizedAt } : {}) };
    // Direct wallets prove ownership through the sender. Smart wallets are
    // attributed through their own finalized protocol events.
    const attributed = sender === i.wallet || indexed;
    const next = nextIntentState(state, { receipt: attributed ? receipt : null, canonicalHash, indexed, finalizedBlock: finalized, now: Date.now() });
    const { submittedAt: _s, ...fields } = next;
    await ctx.runMutation(internal.intents.apply, { id: i._id, expected: i.status, expectedCheckedAt: i.checkedAt, fullBatch: intents.length >= TRACK_BATCH, next: next === state ? null : fields });
    // Points are credited on the run that first finds the transaction on chain, and again when it settles in case that
    // call failed; each award counts once. Settling alone takes over 25 minutes for a swap or an Umbrella action (the
    // indexer never exports them), so a wallet that had just swapped still read "not earned" (S7-63).
    const mined = i.status === "pending" && next.status === "included";
    const credit = receipt?.success && attributed && (mined || next.status === "confirmed" || next.status === "indexed");
    // A confirmed borrow, repay, deposit or pledge completes its quest: the router's calls emit Spoke events the log
    // quests do not name, so the intent is the record (B1v, 15 Dec: borrow and repay quests never credited).
    if (credit) {
      try {
        await ctx.runMutation(internal.intents.awardQuest, { wallet: i.wallet, kind: i.kind });
      } catch (e) {
        console.error(`quest ${chainId} ${i.txHash}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // Its fee transfer earns points. A failure here never stops tracking.
    if (credit && (FEE_ACTIONS as readonly string[]).includes(i.kind)) {
      try {
        const transfers = feeRecipient ? feeTransfers(logs, i.wallet, feeRecipient) : [];
        if (transfers.length > 0) await ctx.runMutation(internal.intents.awardFee, { wallet: i.wallet, chainId, txHash: i.txHash, transfers });
      } catch (e) {
        console.error(`fee points ${chainId} ${i.txHash}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }));
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}
