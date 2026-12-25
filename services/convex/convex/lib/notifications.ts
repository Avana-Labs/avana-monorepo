// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// `notify` is idempotent per (wallet, dedupeKey), honours the wallet's alert settings for the kind (lib/preferences.ts) and, when the wallet has a push subscription, schedules the Web Push send.

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { INTENT_ACTIONS, UNKNOWN_ACTION, outcomeBody, renderNotificationText } from "./notificationText.ts";
import { NOTIFICATION_TRANSLATIONS } from "./notificationTranslations.ts";
import { type AlertSettings, alertSettingsFor } from "./preferences.ts";

export type NotificationCategory = "earn" | "borrow" | "loop" | "rewards" | "positions";
export type NotificationKind = "tx" | "health" | "liquidation-risk" | "liquidation" | "rewards-ready" | "rate-change" | "ask-checkin";

export interface NotificationInput {
  readonly wallet: string;
  readonly category: NotificationCategory;
  readonly kind: NotificationKind;
  readonly title: string;
  readonly body: string;
  readonly href?: string;
  readonly dedupeKey: string;
  readonly at?: number;
}

export type NotifyCtx = Pick<MutationCtx, "db"> & Partial<Pick<MutationCtx, "scheduler">>;

/** Whether the wallet's settings let a notification of this kind through. Liquidations and health alerts always pass. */
export function alertAllowed(kind: NotificationKind, s: AlertSettings): boolean {
  switch (kind) {
    case "tx":
      return s.transactionUpdates;
    case "liquidation-risk":
      return s.liquidationRisk;
    case "rewards-ready":
      return s.rewardsReady;
    case "rate-change":
      return s.rateChanges;
    default:
      return true;
  }
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export async function notify(ctx: NotifyCtx, n: NotificationInput): Promise<Id<"notifications"> | null> {
  const wallet = n.wallet.toLowerCase();
  const seen = await ctx.db.query("notifications").withIndex("by_wallet_dedupe", (q) => q.eq("wallet", wallet).eq("dedupeKey", n.dedupeKey)).first();
  if (seen) return null;
  const profile = await ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
  if (!alertAllowed(n.kind, alertSettingsFor(profile))) return null;
  const id = await ctx.db.insert("notifications", {
    wallet,
    category: n.category,
    kind: n.kind,
    title: clip(n.title, 120),
    body: clip(n.body, 500),
    ...(n.href ? { href: n.href.slice(0, 300) } : {}),
    dedupeKey: n.dedupeKey,
    createdAt: n.at ?? Date.now(),
  });
  if (ctx.scheduler && (await ctx.db.query("pushSubscriptions").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).first())) {
    await ctx.scheduler.runAfter(0, internal.wallet.push.send, { notificationId: id });
  }
  return id;
}

export function categoryOfIntent(kind: string, page?: { scope: "lend" | "asset" | "pool" }): NotificationCategory {
  switch (kind) {
    case "supply":
    case "withdraw":
    case "stake":
    case "unstake":
    case "claimRewards":
    case "swap":
      return "earn";
    case "loop":
    case "deleverage":
    case "close":
      return "loop";
    case "approve":
      return page?.scope === "lend" || page === undefined ? "earn" : "borrow";
    default:
      return "borrow";
  }
}

export const txReceiptHref = (txHash: string) => `/activity/${encodeURIComponent(txHash.toLowerCase())}`;

export const txDedupeKey = (txHashOrId: string, outcome: "confirmed" | "failed" | "dropped") => `tx:${txHashOrId}:${outcome}`;

export function intentNotice(
  i: { wallet: string; txHash: string; kind: string; page?: { scope: "lend" | "asset" | "pool"; slug: string } },
  status: string,
): NotificationInput | null {
  const outcome = status === "confirmed" || status === "indexed" ? "confirmed" : status === "failed" ? "failed" : status === "dropped" ? "dropped" : null;
  if (!outcome) return null;
  // "Deposit: confirmed on chain.": the app's own name for the action, never "Supply".
  const body = outcomeBody(outcome, INTENT_ACTIONS[i.kind] ?? UNKNOWN_ACTION);
  return {
    wallet: i.wallet,
    category: categoryOfIntent(i.kind, i.page),
    kind: "tx",
    title: outcome === "confirmed" ? "Transaction confirmed" : "Transaction failed",
    body,
    href: txReceiptHref(i.txHash),
    dedupeKey: txDedupeKey(i.txHash, outcome),
  };
}

const EVENT_NOTICES: Readonly<Record<string, { category: NotificationCategory; title: string; body: string }>> = {
  "AaveSpoke.Supply": { category: "earn", title: "Deposit confirmed", body: "Your deposit to Earn is confirmed on chain." },
  "AaveSpoke.Withdraw": { category: "earn", title: "Withdrawal confirmed", body: "Your withdrawal from Earn is confirmed on chain." },
  "AaveAdapter.Borrowed": { category: "borrow", title: "Borrow confirmed", body: "Your borrow is confirmed on chain." },
  "AaveAdapter.Repaid": { category: "borrow", title: "Repayment confirmed", body: "Your repayment is confirmed on chain." },
  "AaveAdapter.RepaidWithCollateral": { category: "borrow", title: "Repayment confirmed", body: "Your repayment with collateral is confirmed on chain." },
  "FlashloanRepay.RepaidWithCollateral": { category: "borrow", title: "Repayment confirmed", body: "Your repayment with collateral is confirmed on chain." },
  "AaveAdapter.Pledged": { category: "borrow", title: "Position pledged", body: "Your liquidity position is pledged as collateral." },
  "AaveAdapter.CollateralAdded": { category: "borrow", title: "Collateral added", body: "Your collateral deposit is confirmed on chain." },
  "AaveAdapter.Withdrawn": { category: "borrow", title: "Position withdrawn", body: "Your pledged position was withdrawn to your wallet." },
};

/** Liquidation events: always notified, under Positions. */
const LIQUIDATION_KINDS: ReadonlySet<string> = new Set(["LiquidationModule.Liquidated", "AaveSpoke.LiquidationCall"]);

/** Imported logs older than this notify nothing: a first import or a replay must not flood a wallet with old news. */
export const EVENT_NOTICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function walletOfLog(log: { wallet?: string; args: unknown }): string | null {
  if (log.wallet) return log.wallet;
  const w = (log.args as { wallet?: unknown } | null)?.wallet;
  return typeof w === "string" && /^0x[0-9a-fA-F]{40}$/.test(w) ? w.toLowerCase() : null;
}

/** Notifies the wallet of an imported log: a liquidation always; a borrow, repay, pledge, withdrawal or supply only when no intent of the wallet covers the transaction (the tracker notifies those), with the dedupe key the tracker would use, so the two never both write. */
export async function notifyForLog(
  ctx: NotifyCtx,
  log: { kind: string; chainId: number; txHash: string; at: number; wallet?: string; args: unknown },
  now = Date.now(),
): Promise<void> {
  if (!Number.isFinite(log.at) || now - log.at > EVENT_NOTICE_MAX_AGE_MS) return;
  const wallet = walletOfLog(log);
  if (!wallet) return;
  if (LIQUIDATION_KINDS.has(log.kind)) {
    await notify(ctx, {
      wallet,
      category: "positions",
      kind: "liquidation",
      title: "Position liquidated",
      body: "One of your borrow positions was liquidated. Open your positions to see what remains.",
      href: "/portfolio",
      dedupeKey: `liquidation:${log.txHash}`,
      at: log.at,
    });
    return;
  }
  const notice = EVENT_NOTICES[log.kind];
  if (!notice) return;
  const covered = await ctx.db.query("intents").withIndex("by_wallet_tx", (q) => q.eq("wallet", wallet).eq("chainId", log.chainId).eq("txHash", log.txHash)).first();
  if (covered) return;
  await notify(ctx, { wallet, category: notice.category, kind: "tx", title: notice.title, body: notice.body, href: txReceiptHref(log.txHash), dedupeKey: txDedupeKey(log.txHash, "confirmed"), at: log.at });
}

export function notificationInLanguage(n: { title: string; body: string }, language: string | undefined): { title: string; body: string } {
  const code = (language ?? "EN").trim().toUpperCase();
  const translate = (key: string) => NOTIFICATION_TRANSLATIONS[key]?.[code] ?? key;
  return { title: renderNotificationText(n.title, translate), body: renderNotificationText(n.body, translate) };
}
