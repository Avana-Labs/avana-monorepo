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
import { awardFeePoints, feesPaid, topicOf, type ReceiptLog } from "./lib/feePoints.ts";
import { FEE_ACTIONS } from "./lib/fees.ts";
import { isBatchedSwap, isQuestCall, isQuestFee } from "./lib/questCalls.ts";
import { QUEST_OF_INTENT_KIND, awardQuestForIntent } from "./lib/rewards.ts";
import { intentNotice, notify } from "./lib/notifications.ts";
import { rpcClient } from "./lib/rpc.ts";
import { consumeWriteBudget } from "./writeRateLimit";
import { requireWalletSession } from "./walletAuth";

const TX_HASH = /^0x[0-9a-f]{64}$/;
/** Open intents read per tracker run and chain, shared out between the wallets; the rest wait for the next run. */
const TRACK_BATCH = 200;
/** One wallet's intents per run, more than anyone has open at once. A wallet holding this many waits the chain's interval like everyone: its made-up hashes kept the tracker running every second or two, day and night. */
const TRACK_PER_WALLET = 20;
/** Intents whose receipts one run reads at the same time: a burst of 200 requests would hit the node's rate limit. */
const TRACK_PARALLEL = 25;
/** A run starts no more reads after this long, so it ends well before it is taken as lost; the rest go to the next. */
const TRACK_BUDGET_MS = 40_000;
const MAX_OBSERVATIONS = 32;
/** Longer than a run's budget and its last reads. */
const RUN_RECOVERY_MS = 90_000;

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

/** Seconds to the next run while an intent has never been checked, and while more are open than one run holds. */
const UNCHECKED_DELAY = 1;
const BACKLOG_DELAY = 3;
/** How long a hash without a receipt keeps the backlog's pace: a transaction that lands does so well inside it. */
const UNSEEN_MS = 5 * 60 * 1_000;

async function scheduleRun(ctx: MutationCtx, chainId: number, row: Doc<"intentTrackers"> | null, delay = chainSchedule(chainId).intentSeconds) {
  const run = Math.max(Date.now(), (row?.run ?? 0) + 1);
  await ctx.scheduler.runAfter(delay * 1_000, internal.intents.track, { chainId, run });
  const recovery = await ctx.scheduler.runAfter(delay * 1_000 + RUN_RECOVERY_MS, internal.intents.recover, { chainId, run });
  if (row) await ctx.db.patch(row._id, { run, recovery });
  else await ctx.db.insert("intentTrackers", { chainId, run, recovery });
}

export async function wakeTracker(ctx: MutationCtx, chainId: number): Promise<void> {
  const row = await trackerOf(ctx, chainId);
  if (row && Date.now() - row.run < TRACKER_LOST_MS) return;
  await scheduleRun(ctx, chainId, row, UNCHECKED_DELAY);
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

/**
 * The wallet sent another transaction in place of one it had sent (a speed-up, `by`, or a cancel): the first hash will
 * never land. Its intent, while still pending, is closed as dropped with no notice (nothing failed), so Activity no
 * longer lists it as Pending and an hour later as failed; a speed-up's hash is followed in its place, under the same
 * kind. A hash the chain already mined is left alone.
 */
export const replace = mutation({
  args: { wallet: v.string(), chainId: v.number(), txHash: v.string(), by: v.optional(v.string()) },
  handler: async (ctx, { wallet, chainId, txHash, by }) => {
    const w = await requireWalletSession(ctx, wallet);
    const hash = txHash.toLowerCase();
    const next = by?.toLowerCase();
    if (!TX_HASH.test(hash) || (next !== undefined && (!TX_HASH.test(next) || next === hash))) throw codedError("INVALID_INTENT: txHash is a 32-byte hash");
    const row = await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", w).eq("chainId", chainId).eq("txHash", hash)).unique();
    if (!row || row.status !== "pending") return { replaced: false };
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const now = Date.now();
    const history = row.observations ?? [observation(row, row.updatedAt)];
    await ctx.db.patch(row._id, {
      status: "dropped",
      open: false,
      ...(next ? { replacedBy: next } : {}),
      observations: [...history, observation({ status: "dropped" }, now)].slice(-MAX_OBSERVATIONS),
      checkedAt: now,
      updatedAt: now,
    });
    if (next && !(await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", w).eq("chainId", chainId).eq("txHash", next)).unique())) {
      await ctx.db.insert("intents", { wallet: w, chainId, txHash: next, kind: row.kind, ...(row.page ? { page: row.page } : {}), status: "pending", submittedAt: now, open: true, checkedAt: 0, updatedAt: now });
      await wakeTracker(ctx, chainId);
    }
    return { replaced: true };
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

/** The next wallets with open intents after `after`, in address order and round to the first again, up to a batch. */
async function walletsWithOpen(ctx: QueryCtx, chainId: number, after: string | undefined): Promise<string[]> {
  const next = (from: string) =>
    ctx.db.query("intents").withIndex("by_open_wallet", (q) => q.eq("chainId", chainId).eq("open", true).gt("wallet", from)).first();
  const start = after ?? "";
  const wallets: string[] = [];
  let wrapped = start === "";
  for (let from = start; wallets.length < TRACK_BATCH; ) {
    const row = await next(from);
    if (row && !(wrapped && start !== "" && row.wallet > start)) {
      wallets.push(row.wallet);
      from = row.wallet;
    } else if (!wrapped) {
      wrapped = true;
      from = "";
    } else break;
  }
  return wallets;
}

/** One run's intents: each wallet's least recently checked first, then each one's second, until the batch is full. One wallet's thousands of made-up hashes filled every batch and held everyone's status up for hours. */
export const open = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const tracker = await ctx.db.query("intentTrackers").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    const wallets = await walletsWithOpen(ctx, chainId, tracker?.afterWallet);
    const perWallet = await Promise.all(
      wallets.map((wallet) =>
        ctx.db
          .query("intents")
          .withIndex("by_open_wallet", (q) => q.eq("chainId", chainId).eq("open", true).eq("wallet", wallet))
          .take(Math.min(TRACK_PER_WALLET, Math.ceil((4 * TRACK_BATCH) / wallets.length))),
      ),
    );
    const rows = perWallet
      .flatMap((mine) => mine.map((row, place) => ({ row, place })))
      .sort((a, b) => a.place - b.place || a.row.checkedAt - b.row.checkedAt)
      .slice(0, TRACK_BATCH)
      .map(({ row }) => row);
    const intents = await Promise.all(rows.map(async (row) => ({ ...row, indexed: (await indexedEvent(ctx, chainId, row.txHash, row.wallet)) !== null })));
    return { intents, lastWallet: wallets.at(-1), full: intents.length === TRACK_BATCH };
  },
});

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
    fullBatch: v.optional(v.boolean()),
    next: v.union(v.null(), v.object({ status: v.string(), blockNumber: v.optional(v.string()), blockHash: v.optional(v.string()), finalizedAt: v.optional(v.number()) })),
  },
  handler: async (ctx, { id, expected, expectedCheckedAt, fullBatch, next }) => {
    const row = await ctx.db.get(id);
    if (!row || row.status !== expected || (expectedCheckedAt !== undefined && row.checkedAt !== expectedCheckedAt)) return;
    const now = Date.now();
    if (next === null) {
      // An unchanged intent is rewritten only on its first check (so a new one no longer reads as a backlog) or when the open intents fill a batch; otherwise every block would rerun the wallet's transaction subscriptions for nothing.
      if (row.checkedAt === 0 || fullBatch !== false) await ctx.db.patch(id, { checkedAt: now });
      return;
    }
    const status = next.status as IntentStatus;
    const { _id, _creationTime, blockNumber: _b, blockHash: _h, finalizedAt: _f, ...rest } = row;
    const history = row.observations ?? [observation(row, row.updatedAt)];
    const observations = [...history, observation({ ...next, status }, now)].slice(-MAX_OBSERVATIONS);
    await ctx.db.replace(id, { ...rest, ...next, status, observations, open: !isFinal(status, next.finalizedAt), checkedAt: now, updatedAt: now });
    if (status !== row.status) {
      const notice = intentNotice(row, status);
      if (notice) await notify(ctx, notice);
    }
    // Finalized protocol logs award quests and activate referrals in ingest/apply. A client-supplied action label is never evidence of a protocol action.
  },
});


/** Internal: only the tracker calls it, with logs it read itself, so a client never sets an amount. */
export const awardFee = internalMutation({
  args: { wallet: v.string(), chainId: v.number(), txHash: v.string(), transfers: v.array(v.object({ token: v.string(), amount: v.string() })) },
  handler: async (ctx, { wallet, chainId, txHash, transfers }) => awardFeePoints(ctx, { wallet, chainId, txHash, transfers, at: Date.now() }),
});

export const awardQuest = internalMutation({
  args: { wallet: v.string(), kind: v.string(), at: v.optional(v.number()) },
  handler: async (ctx, { wallet, kind, at }) => awardQuestForIntent(ctx, wallet, kind, at ?? Date.now()),
});

/** Intents read per page when closed intents are checked again for their quest. */
const RECHECK_PAGE = 100;

/**
 * A page of a chain's closed, successful intents of a kind that earns a quest, whose wallet has not earned that quest:
 * one tracked before a rule counted it (a swap or a stake in a batch the wallet sent to itself) stays unearned, as
 * nothing reads a closed intent again.
 */
export const unearnedQuestIntents = internalQuery({
  args: { chainId: v.number(), cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { chainId, cursor }) => {
    const page = await ctx.db
      .query("intents")
      .withIndex("by_open", (q) => q.eq("chainId", chainId).eq("open", false))
      .paginate({ cursor, numItems: RECHECK_PAGE });
    const rows: { wallet: string; kind: string; txHash: string; at: number }[] = [];
    for (const i of page.page) {
      if (!Object.hasOwn(QUEST_OF_INTENT_KIND, i.kind) || (i.status !== "confirmed" && i.status !== "indexed")) continue;
      const key = `quest:${QUEST_OF_INTENT_KIND[i.kind]}`;
      const earned = await ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", i.wallet).eq("key", key)).unique();
      if (!earned) rows.push({ wallet: i.wallet, kind: i.kind, txHash: i.txHash, at: i.submittedAt });
    }
    return { rows, cursor: page.continueCursor, done: page.isDone };
  },
});

/**
 * Reads each closed intent `unearnedQuestIntents` finds again, by the rules the tracker applies today, and credits the
 * quests they earn, page by page. Run once per chain after a change to those rules; awards are unique, so a second run
 * credits nothing twice.
 */
export const recheckQuests = internalAction({
  args: { chainId: v.number(), cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { chainId, cursor }): Promise<{ credited: number; done: boolean }> => {
    const { deployment } = await ctx.runQuery(internal.ingest.apply.state, { chainId });
    if (!deployment) return { credited: 0, done: true };
    const page = await ctx.runQuery(internal.intents.unearnedQuestIntents, { chainId, cursor: cursor ?? null });
    // Closed intents are days old: their receipts come from a node that keeps that history.
    const client = rpcClient(chainId, { history: true });
    const earned = new Set<string>();
    for (const i of page.rows) {
      const quest = `${i.wallet}:${QUEST_OF_INTENT_KIND[i.kind]}`;
      if (earned.has(quest)) continue;
      try {
        const receipt = await client.getTransactionReceipt({ hash: i.txHash as `0x${string}` });
        if (receipt.status !== "success") continue;
        if (await earnsQuest(client, deployment, i, receipt.from.toLowerCase(), receipt.logs)) {
          await ctx.runMutation(internal.intents.awardQuest, { wallet: i.wallet, kind: i.kind, at: i.at });
          earned.add(quest);
        }
      } catch (e) {
        console.error(`quest recheck ${chainId} ${i.txHash}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (!page.done) await ctx.scheduler.runAfter(0, internal.intents.recheckQuests, { chainId, cursor: page.cursor });
    return { credited: earned.size, done: page.done };
  },
});

/**
 * Whether a successful transaction earns the quest of its intent's kind: the router's fee names the wallet and the
 * call, or the wallet's own transaction made that call (a swap in a batch it sent to itself included).
 */
async function earnsQuest(
  client: ReturnType<typeof rpcClient>,
  deployment: Parameters<typeof isQuestFee>[0],
  i: { wallet: string; kind: string; txHash: string },
  sender: string | undefined,
  logs: readonly ReceiptLog[],
): Promise<boolean> {
  if (isQuestFee(deployment, i.kind, i.wallet, logs)) return true;
  if (sender !== i.wallet) return false;
  const call = await client.getTransaction({ hash: i.txHash as `0x${string}` });
  return isQuestCall(deployment, i.kind, call, logs) || (i.kind === "swap" && isBatchedSwap(deployment, i.wallet, call, logs));
}

/** One tracker run for a chain: reads the receipt, the canonical hash of the stored block and finality per open intent. */
export const track = internalAction({
  args: { chainId: v.number(), run: v.optional(v.number()) },
  handler: async (ctx, { chainId, run }) => {
    let completed = false;
    let full = false;
    let lastWallet: string | undefined;
    try {
      const batch = await ctx.runQuery(internal.intents.open, { chainId });
      lastWallet = batch.lastWallet;
      full = batch.full;
      await trackOnce(ctx, chainId, batch.intents);
      completed = true;
    } finally {
      await ctx.runMutation(internal.intents.afterTrack, { chainId, completed, full, ...(lastWallet ? { lastWallet } : {}), ...(run !== undefined ? { run } : {}) });
    }
  },
});

export const afterTrack = internalMutation({
  args: { chainId: v.number(), run: v.optional(v.number()), completed: v.optional(v.boolean()), full: v.optional(v.boolean()), lastWallet: v.optional(v.string()) },
  handler: async (ctx, { chainId, run, completed, full, lastWallet }) => {
    const row = await trackerOf(ctx, chainId);
    if (!row || row.run !== run) return;
    if (row.recovery) await ctx.scheduler.cancel(row.recovery);
    // Even after a failed run: a wallet whose intents fail to read must not hold its turn.
    if (lastWallet) await ctx.db.patch(row._id, { afterWallet: lastWallet });
    const next = await ctx.db.query("intents").withIndex("by_open", (q) => q.eq("chainId", chainId).eq("open", true)).first();
    const crowded = next !== null && (await ctx.db.query("intents").withIndex("by_open_wallet", (q) => q.eq("chainId", chainId).eq("open", true).eq("wallet", next.wallet)).take(TRACK_PER_WALLET)).length === TRACK_PER_WALLET;
    // A hash the node has not seen for minutes is made up, or lost: it is still read, but never sets the pace.
    const waiting = next !== null && (next.status !== "pending" || Date.now() - next.submittedAt < UNSEEN_MS);
    const overdue = next !== null && full === true && waiting && next.checkedAt < Date.now() - chainSchedule(chainId).intentSeconds * 1_000;
    const delay = completed !== true || crowded ? undefined : next?.checkedAt === 0 ? UNCHECKED_DELAY : overdue ? BACKLOG_DELAY : undefined;
    if (next) await scheduleRun(ctx, chainId, row, delay);
    else await ctx.db.delete(row._id);
  },
});

export const recover = internalMutation({
  args: { chainId: v.number(), run: v.number() },
  handler: async (ctx, { chainId, run }) => {
    const row = await trackerOf(ctx, chainId);
    if (!row || row.run !== run) return;
    if (await hasOpen(ctx, chainId)) await scheduleRun(ctx, chainId, row, UNCHECKED_DELAY);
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

type OpenIntent = Doc<"intents"> & { indexed: boolean };

async function trackOnce(ctx: ActionCtx, chainId: number, intents: readonly OpenIntent[]): Promise<void> {
  if (intents.length === 0) return;
  const client = rpcClient(chainId);
  const finalized = await client.getBlock({ blockTag: "finalized" }).then((b) => b.number.toString(), () => null);
  const { deployment } = await ctx.runQuery(internal.ingest.apply.state, { chainId });
  const blockHashes = new Map<string, Promise<string | null>>();
  const hashOfBlock = (blockNumber: string) => {
    const known = blockHashes.get(blockNumber) ?? client.getBlock({ blockNumber: BigInt(blockNumber) }).then((b) => b.hash?.toLowerCase() ?? null, () => null);
    blockHashes.set(blockNumber, known);
    return known;
  };
  const trackIntent = async (i: OpenIntent) => {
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
    const canonicalHash = i.blockNumber ? await hashOfBlock(i.blockNumber) : null;
    const indexed = i.indexed;
    const state: IntentState = { status: i.status, submittedAt: i.submittedAt, ...(i.blockNumber ? { blockNumber: i.blockNumber } : {}), ...(i.blockHash ? { blockHash: i.blockHash } : {}), ...(i.finalizedAt !== undefined ? { finalizedAt: i.finalizedAt } : {}) };
    const attributed = sender === i.wallet || indexed || logs.some((log) => log.topics.some((topic) => topic.toLowerCase() === topicOf(i.wallet)));
    const next = nextIntentState(state, { receipt: attributed ? receipt : null, canonicalHash, indexed, finalizedBlock: finalized, now: Date.now() });
    const { submittedAt: _s, ...fields } = next;
    await ctx.runMutation(internal.intents.apply, { id: i._id, expected: i.status, expectedCheckedAt: i.checkedAt, fullBatch: intents.length >= TRACK_BATCH, next: next === state ? null : fields });
    // Settling alone takes over 25 minutes for a swap or an Umbrella action (the indexer never exports them), so a wallet that had just swapped still read "not earned".
    const mined = i.status === "pending" && next.status === "included";
    const credit = receipt?.success && attributed && (mined || next.status === "confirmed" || next.status === "indexed");
    // A confirmed borrow, repay, deposit or pledge completes its quest: the router's calls emit Spoke events the log
    // quests do not name, so the intent is the record (else borrow and repay quests are never credited). The kind is
    // the client's word: the wallet's own transaction must have made that call. A batch goes to the wallet itself, or
    // through a bundler, and counts by the events of the contracts it called.
    if (credit && deployment && Object.hasOwn(QUEST_OF_INTENT_KIND, i.kind)) {
      try {
        if (await earnsQuest(client, deployment, i, sender, logs)) await ctx.runMutation(internal.intents.awardQuest, { wallet: i.wallet, kind: i.kind });
      } catch (e) {
        console.error(`quest ${chainId} ${i.txHash}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    // The fee its action paid earns points, as the Avana routers' own events state it: anyone can send the fee wallet a token. A failure here never stops tracking.
    if (credit && deployment?.routers && (FEE_ACTIONS as readonly string[]).includes(i.kind)) {
      try {
        const transfers = feesPaid(logs, i.wallet, [deployment.routers.actionRouter, deployment.routers.borrowRouter]);
        if (transfers.length > 0) await ctx.runMutation(internal.intents.awardFee, { wallet: i.wallet, chainId, txHash: i.txHash, transfers });
      } catch (e) {
        console.error(`fee points ${chainId} ${i.txHash}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  };
  // TRACK_PARALLEL workers take the batch in order: a slow receipt holds one of them, never the other wallets'.
  const stopAt = Date.now() + TRACK_BUDGET_MS;
  const queue = intents.values();
  const failures: unknown[] = [];
  await Promise.all(
    Array.from({ length: Math.min(TRACK_PARALLEL, intents.length) }, async () => {
      for (const intent of queue) {
        await trackIntent(intent).catch((error: unknown) => failures.push(error));
        if (Date.now() > stopAt) return;
      }
    }),
  );
  if (failures.length > 0) throw failures[0];
}
