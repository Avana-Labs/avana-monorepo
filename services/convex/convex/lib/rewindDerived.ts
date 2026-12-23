// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// What a rewind takes back besides the log itself (B10, 23 Dec: notifications and points outlived a rewound log).
// `applyPage` (ingest/apply.ts) does five things per stored log of a wallet: notes its first sign (lib/membership.ts),
// awards the log's quest and "Connect your wallet" (lib/rewards.ts), activates its referral (lib/referrals.ts), adds a
// Lend supply's USD to the volume total, and notifies the wallet (lib/notifications.ts). `undoDerivedOfLog` undoes each
// as if the log had never been stored, and keeps whatever another source still earns: a remaining log, an on-chain
// intent of the wallet, a sign-in or a profile. Fee points come from the intent tracker, not the import; the fee award of
// the rewound transaction is taken back too unless the wallet's intent for it still reads as on chain (the tracker
// awards again if it comes back). A Web Push already sent cannot be unsent; only the stored notification goes.
//
// The rewind deletes logs newest first (ingest/apply.ts `logsAbove`), and a ledger row is only touched when its time is
// the rewound log's: that log was the first to earn it, so every other rewound log of the kind is already gone and the
// scans below skip at most the logs of the same block. Every read is on an index.

import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { txDedupeKey } from "./notifications.ts";
import { checkRewardsReady } from "./redemption.ts";
import { ACTIVE_REFERRALS_FOR_QUEST, bumpReferralTotals } from "./referrals.ts";
import { ALSO_QUESTS_OF_INTENT_KIND, QUEST_OF_INTENT_KIND, QUEST_OF_LOG, SUPPLY_QUEST_ID, SUPPLY_QUEST_USD, supplyUsdOfLog } from "./rewards.ts";

type Ctx = Pick<MutationCtx, "db">;
type Log = Doc<"ingestedLogs">;
/** Whether a log is one of the logs being rewound (stored above the rewind's block on its chain). */
export type IsRewound = (l: Log) => boolean;

const CONNECT_QUEST = "connect-wallet";
const ACTIVE_QUEST = "bring-3-active-users";
/** Intent states in which the tracker credited the transaction (intents.ts `trackOnce`). */
const ON_CHAIN: readonly Doc<"intents">["status"][] = ["included", "confirmed", "indexed"];
/** How many of a wallet's notifications since the log are read for its "Rewards ready" notice. */
const NOTICE_SCAN = 200;

// Duplicated from lib/notifications.ts (`LIQUIDATION_KINDS`, `EVENT_NOTICES`, `walletOfLog`, not exported there): the
// logs `notifyForLog` writes a notification for, and under which wallet. Keep them in step with that file.
const LIQUIDATION_KINDS: ReadonlySet<string> = new Set(["LiquidationModule.Liquidated", "AaveSpoke.LiquidationCall"]);
const NOTICE_KINDS: ReadonlySet<string> = new Set([
  "AaveSpoke.Supply",
  "AaveSpoke.Withdraw",
  "AaveAdapter.Borrowed",
  "AaveAdapter.Repaid",
  "AaveAdapter.RepaidWithCollateral",
  "FlashloanRepay.RepaidWithCollateral",
  "AaveAdapter.Pledged",
  "AaveAdapter.CollateralAdded",
  "AaveAdapter.Withdrawn",
]);
function walletOfLog(log: { wallet?: string; args: unknown }): string | null {
  if (log.wallet) return log.wallet;
  const w = (log.args as { wallet?: unknown } | null)?.wallet;
  return typeof w === "string" && /^0x[0-9a-fA-F]{40}$/.test(w) ? w.toLowerCase() : null;
}

/** The log kinds that earn a quest: every quest kind for "Connect your wallet" (`awardQuestForLog` awards it with each). */
function logKindsOf(questId: string): string[] {
  return Object.keys(QUEST_OF_LOG).filter((k) => questId === CONNECT_QUEST || QUEST_OF_LOG[k] === questId);
}

/** The intent kinds that earn a quest (`awardQuestForIntent`), "Connect your wallet" with each. */
function intentKindsOf(questId: string): string[] {
  return Object.keys(QUEST_OF_INTENT_KIND).filter(
    (k) => questId === CONNECT_QUEST || QUEST_OF_INTENT_KIND[k] === questId || (ALSO_QUESTS_OF_INTENT_KIND[k] ?? []).includes(questId),
  );
}

/** The time of the wallet's earliest remaining log of `kinds` (stored after `storedAfter` when given), or null. */
async function earliestLog(ctx: Ctx, wallet: string, kinds: readonly string[], rewound: IsRewound, storedAfter?: number): Promise<number | null> {
  let best: number | null = null;
  for (const kind of kinds) {
    for await (const x of ctx.db.query("ingestedLogs").withIndex("by_wallet_kind", (q) => q.eq("wallet", wallet).eq("kind", kind))) {
      if (best !== null && x.at >= best) break;
      if (rewound(x) || !(x.at > 0) || (storedAfter !== undefined && x._creationTime <= storedAfter)) continue;
      best = x.at;
      break;
    }
  }
  return best;
}

/** Whether an intent of the wallet of one of `kinds` is on chain: the tracker credited its quest. */
async function onChainIntent(ctx: Ctx, wallet: string, kinds: readonly string[]): Promise<boolean> {
  for (const kind of kinds) {
    for (const status of ON_CHAIN) {
      if (await ctx.db.query("intents").withIndex("by_wallet_kind_status", (q) => q.eq("wallet", wallet).eq("kind", kind).eq("status", status)).first()) return true;
    }
  }
  return false;
}

/** Deletes a ledger row and takes its points (and quest) out of the wallet's running totals. */
async function removeEvent(ctx: Ctx, ev: Doc<"rewardEvents">, questId: string | null, now: number): Promise<void> {
  await ctx.db.delete(ev._id);
  const totals = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", ev.wallet)).unique();
  if (!totals) return;
  const questPoints = ev.kind === "quest" ? Math.max(0, totals.questPoints - ev.points) : totals.questPoints;
  const feePoints = ev.kind === "fee" ? Math.max(0, totals.feePoints - ev.points) : totals.feePoints;
  const i = questId === null ? -1 : totals.questIds.indexOf(questId);
  const questIds = i < 0 ? totals.questIds : [...totals.questIds.slice(0, i), ...totals.questIds.slice(i + 1)];
  await ctx.db.patch(totals._id, { questPoints, feePoints, questIds, points: questPoints + feePoints, updatedAt: now });
}

/**
 * The quest `questId` the log earned (its time is the log's): moved to the wallet's earliest remaining log that earns
 * it, kept when an on-chain intent or (for "Connect your wallet") a sign-in earns it, else taken back. Returns whether
 * points were taken back.
 */
async function undoQuest(ctx: Ctx, wallet: string, questId: string, l: Log, rewound: IsRewound, now: number): Promise<boolean> {
  const ev = await ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", wallet).eq("key", `quest:${questId}`)).unique();
  if (!ev || ev.kind !== "quest" || ev.at !== l.at) return false;
  const next = await earliestLog(ctx, wallet, logKindsOf(questId), rewound);
  if (next !== null) {
    if (next !== ev.at) await ctx.db.patch(ev._id, { at: next });
    return false;
  }
  if (await onChainIntent(ctx, wallet, intentKindsOf(questId))) return false;
  if (questId === CONNECT_QUEST && (await ctx.db.query("siweSessions").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).first())) return false;
  await removeEvent(ctx, ev, questId, now);
  return true;
}

/** The fee points of the log's transaction, unless the wallet's intent for it still reads as on chain. */
async function undoFeePoints(ctx: Ctx, wallet: string, l: Log, now: number): Promise<boolean> {
  const ev = await ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", wallet).eq("key", `fee:${l.chainId}:${l.txHash.toLowerCase()}`)).unique();
  if (!ev || ev.kind !== "fee") return false;
  const intent = await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", wallet).eq("chainId", l.chainId).eq("txHash", l.txHash)).first();
  if (intent && ON_CHAIN.includes(intent.status)) return false;
  await removeEvent(ctx, ev, null, now);
  return true;
}

/** A Lend supply's USD out of the volume total (the value stored with the log); the volume quest goes once under $500. */
async function undoSupply(ctx: Ctx, wallet: string, l: Log, now: number): Promise<boolean> {
  if (l.kind !== "AaveSpoke.Supply") return false;
  // Logs stored before `supplyUsd` was kept are valued again at today's price: the closest the rewind can get.
  const usd = l.supplyUsd ?? (await supplyUsdOfLog(ctx, l));
  if (!Number.isFinite(usd) || usd <= 0) return false;
  const totals = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  if (!totals) return false;
  const left = (totals.supplyUsd ?? 0) - usd;
  // A float sum taken back to (almost) nothing is nothing.
  const supplyUsd = left > 1e-6 ? left : 0;
  await ctx.db.patch(totals._id, { supplyUsd, updatedAt: now });
  if (supplyUsd < SUPPLY_QUEST_USD) {
    const ev = await ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", wallet).eq("key", `quest:${SUPPLY_QUEST_ID}`)).unique();
    if (ev) await removeEvent(ctx, ev, SUPPLY_QUEST_ID, now);
  }
  return true;
}

/** The first sign the log set: the earliest remaining log or the profile's creation, else no membership row. */
async function undoFirstSeen(ctx: Ctx, wallet: string, l: Log, rewound: IsRewound, now: number): Promise<boolean> {
  const m = await ctx.db.query("memberships").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  if (!m || m.source !== "onchain" || m.firstSeenAt !== l.at) return false;
  let next: { at: number; source: "onchain" | "profile" } | null = null;
  for await (const x of ctx.db.query("ingestedLogs").withIndex("by_wallet", (q) => q.eq("wallet", wallet))) {
    if (rewound(x) || !(x.at > 0)) continue;
    next = { at: x.at, source: "onchain" };
    break;
  }
  const profile = await ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  if (profile && profile.createdAt > 0 && (next === null || profile.createdAt < next.at)) next = { at: profile.createdAt, source: "profile" };
  if (next === null) await ctx.db.delete(m._id);
  else await ctx.db.patch(m._id, { firstSeenAt: next.at, source: next.source, updatedAt: now });
  return true;
}

/**
 * The referral activation the log made: moved to the first remaining action log stored after the attribution (the one
 * that would have activated it), else cleared with the owner's active count; the owner's "3 active" quest follows.
 * Returns the owner when its points were taken back.
 */
async function undoActivation(ctx: Ctx, wallet: string, l: Log, rewound: IsRewound, now: number): Promise<string | null> {
  if (!Object.hasOwn(QUEST_OF_LOG, l.kind)) return null;
  const row = await ctx.db.query("referralAttributions").withIndex("by_referred", (q) => q.eq("referred", wallet)).unique();
  if (!row || row.activatedAt !== l.at) return null;
  const next = await earliestLog(ctx, wallet, Object.keys(QUEST_OF_LOG), rewound, row.capturedAt);
  if (next !== null) await ctx.db.patch(row._id, { activatedAt: next });
  else {
    await ctx.db.patch(row._id, { activatedAt: undefined });
    await bumpReferralTotals(ctx, row.owner, { invited: 0, active: -1 }, now);
  }
  const ev = await ctx.db.query("rewardEvents").withIndex("by_wallet_key", (q) => q.eq("wallet", row.owner).eq("key", `quest:${ACTIVE_QUEST}`)).unique();
  if (!ev) return null;
  const invited = await ctx.db.query("referralAttributions").withIndex("by_owner", (q) => q.eq("owner", row.owner)).take(1000);
  const times = invited.flatMap((r) => (r.activatedAt === undefined ? [] : [r.activatedAt])).sort((a, b) => a - b);
  if (times.length < ACTIVE_REFERRALS_FOR_QUEST) {
    await removeEvent(ctx, ev, ACTIVE_QUEST, now);
    return row.owner;
  }
  // Still three active: the quest was earned when this activation made the third, so it moves to the third's time.
  const third = times[ACTIVE_REFERRALS_FOR_QUEST - 1]!;
  if (ev.at === l.at && third !== ev.at) await ctx.db.patch(ev._id, { at: third });
  return null;
}

/**
 * After points were taken back: an empty totals row goes, and a "Rewards ready" alert that no longer holds is re-armed,
 * its notice (written at or after the log's time) deleted with it. Absent rows read as nothing earned and not notified.
 */
async function settleRewards(ctx: Ctx, wallet: string, since: number, now: number): Promise<void> {
  const totals = await ctx.db.query("rewardTotals").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  if (totals && totals.questPoints === 0 && totals.feePoints === 0 && totals.questIds.length === 0 && !((totals.supplyUsd ?? 0) > 0) && !((totals.redeemedPoints ?? 0) > 0)) {
    await ctx.db.delete(totals._id);
  }
  const alert = await ctx.db.query("rewardAlerts").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  if (!alert?.notified) return;
  // With the alert already set this only clears it (when the points no longer reach a step); it never notifies.
  await checkRewardsReady(ctx, wallet, now);
  if ((await ctx.db.get(alert._id))?.notified) return;
  let read = 0;
  for await (const n of ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", wallet).gte("createdAt", since)).order("desc")) {
    if (n.kind === "rewards-ready") {
      await ctx.db.delete(n._id);
      break;
    }
    if (++read >= NOTICE_SCAN) break;
  }
  await ctx.db.delete(alert._id);
}

/** The notification `notifyForLog` wrote for the log (under the same key and wallet), unless an intent owns it. */
async function undoNotification(ctx: Ctx, l: Log): Promise<void> {
  const wallet = walletOfLog(l);
  if (!wallet) return;
  const liquidation = LIQUIDATION_KINDS.has(l.kind);
  if (!liquidation && !NOTICE_KINDS.has(l.kind)) return;
  // An intent of the wallet for the transaction means the tracker wrote (or will write) this key: it is the tracker's.
  if (!liquidation && (await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", wallet).eq("chainId", l.chainId).eq("txHash", l.txHash)).first())) return;
  const key = liquidation ? `liquidation:${l.txHash}` : txDedupeKey(l.txHash, "confirmed");
  for (const n of await ctx.db.query("notifications").withIndex("by_wallet_dedupe", (q) => q.eq("wallet", wallet).eq("dedupeKey", key)).collect()) {
    // A Web Push already sent for it cannot be taken back; the stored notification can.
    if (n.kind === (liquidation ? "liquidation" : "tx")) await ctx.db.delete(n._id);
  }
}

/** Undoes everything `applyPage` derived from the stored log `l` (already deleted or about to be), exactly and idempotently. */
export async function undoDerivedOfLog(ctx: Ctx, l: Log, rewound: IsRewound, now: number): Promise<void> {
  await undoNotification(ctx, l);
  if (!l.wallet) return;
  const wallet = l.wallet.toLowerCase();
  let changed = await undoFeePoints(ctx, wallet, l, now);
  changed = (await undoSupply(ctx, wallet, l, now)) || changed;
  const questId = QUEST_OF_LOG[l.kind];
  if (questId && l.at > 0) {
    changed = (await undoQuest(ctx, wallet, questId, l, rewound, now)) || changed;
    changed = (await undoQuest(ctx, wallet, CONNECT_QUEST, l, rewound, now)) || changed;
  }
  if (l.at > 0) changed = (await undoFirstSeen(ctx, wallet, l, rewound, now)) || changed;
  const owner = l.at > 0 ? await undoActivation(ctx, wallet, l, rewound, now) : null;
  if (changed) await settleRewards(ctx, wallet, l.at, now);
  if (owner) await settleRewards(ctx, owner, l.at, now);
}
