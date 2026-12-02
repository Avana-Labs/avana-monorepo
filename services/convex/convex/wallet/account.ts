// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Everything the app keeps for one wallet, in one read (`wallet.account.overview`): the profile and its preferences,
// the membership, the positions behind the wallet's accounts, its recent transactions and on-chain debt and Loop
// events, notifications, rewards, referrals, pinned markets, Ask AI threads and support requests. Every table is read
// through a wallet-first index and every list is bounded, so the read stays small however long the wallet's history.
// Only the wallet's own signed-in session can read it. Read it once (`client.query`, for an export or an account page),
// never as a live subscription: it reads about fifteen tables, so any change to any of them would rerun it.

import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import { query } from "../_generated/server";
import { activeRedemptions, pointBalance } from "../lib/redemption.ts";
import { requireWalletSession } from "../walletAuth";
import { firstSeenOf } from "./membership.ts";

/** Accounts (one per market the wallet borrowed in) read at most. */
const ACCOUNTS_MAX = 100;
const INTENTS_MAX = 50;
const EVENTS_MAX = 50;
const NOTIFICATIONS_MAX = 20;
/** Unread notifications counted at most (the badge shows "500+" beyond it). */
const UNREAD_COUNT_MAX = 500;
const PINNED_MAX = 200;
const ASK_AI_THREADS_MAX = 20;
const SUPPORT_MAX = 20;
const REDEMPTIONS_MAX = 50;

const debtEventOf = (e: Doc<"accountDebtEvents">) => ({
  chainId: e.chainId,
  spoke: e.spoke,
  proxy: e.proxy,
  kind: e.kind,
  ...(e.reserveId === undefined ? {} : { reserveId: e.reserveId }),
  ...(e.amount === undefined ? {} : { amount: e.amount }),
  ...(e.riskPremiumBps === undefined ? {} : { riskPremiumBps: e.riskPremiumBps }),
  blockNumber: e.blockNumber,
  txHash: e.txHash,
  at: e.at,
});

const loopExecutionOf = (e: Doc<"loopExecutions">) => ({
  chainId: e.chainId,
  positionKey: e.positionKey,
  ...(e.integrationId === undefined ? {} : { integrationId: e.integrationId }),
  ...(e.marketId === undefined ? {} : { marketId: e.marketId }),
  kind: e.kind,
  ...(e.reserveId === undefined ? {} : { reserveId: e.reserveId }),
  borrowed: e.borrowed,
  repaid: e.repaid,
  finalDebt: e.finalDebt,
  healthFactorWad: e.healthFactorWad,
  blockNumber: e.blockNumber,
  txHash: e.txHash,
  at: e.at,
});

export const overview = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }) => {
    const w = await requireWalletSession(ctx, wallet);
    const now = Date.now();
    const [
      profile,
      member,
      accounts,
      intents,
      debtEvents,
      loopExecutions,
      notifications,
      unread,
      balance,
      redemptions,
      referralCode,
      referralTotals,
      pinned,
      threads,
      support,
    ] = await Promise.all([
      ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
      firstSeenOf(ctx, w),
      ctx.db.query("accounts").withIndex("by_wallet", (q) => q.eq("wallet", w)).take(ACCOUNTS_MAX),
      ctx.db.query("intents").withIndex("by_wallet", (q) => q.eq("wallet", w)).order("desc").take(INTENTS_MAX),
      ctx.db.query("accountDebtEvents").withIndex("by_wallet_at", (q) => q.eq("wallet", w)).order("desc").take(EVENTS_MAX),
      ctx.db.query("loopExecutions").withIndex("by_wallet_at", (q) => q.eq("wallet", w)).order("desc").take(EVENTS_MAX),
      ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", w)).order("desc").take(NOTIFICATIONS_MAX),
      ctx.db.query("notifications").withIndex("by_wallet_read", (q) => q.eq("wallet", w).eq("readAt", undefined)).take(UNREAD_COUNT_MAX),
      pointBalance(ctx, w, now),
      activeRedemptions(ctx, w, now),
      ctx.db.query("referralCodes").withIndex("by_wallet", (q) => q.eq("wallet", w)).unique(),
      ctx.db.query("referralTotals").withIndex("by_owner", (q) => q.eq("owner", w)).unique(),
      ctx.db.query("pinnedMarkets").withIndex("by_wallet_slug", (q) => q.eq("wallet", w)).take(PINNED_MAX),
      ctx.db
        .query("askAIThreads")
        .withIndex("by_owner_status_updated", (q) => q.eq("ownerSubject", w).eq("status", "active"))
        .order("desc")
        .take(ASK_AI_THREADS_MAX),
      ctx.db.query("supportRequests").withIndex("by_wallet_created", (q) => q.eq("wallet", w)).order("desc").take(SUPPORT_MAX),
    ]);
    const positions = (
      await Promise.all(
        accounts.map((a) =>
          ctx.db.query("positions").withIndex("by_key", (q) => q.eq("chainId", a.chainId).eq("spoke", a.spoke).eq("proxy", a.proxy)).unique(),
        ),
      )
    ).map((p, i) => {
      const a = accounts[i]!;
      return {
        chainId: a.chainId,
        spoke: a.spoke,
        proxy: a.proxy,
        integrationId: a.integrationId,
        marketId: a.marketId,
        ...(p ? { collateralUnits: p.collateralUnits, collateralUsd8: p.collateralUsd8, debtUsd8: p.debtUsd8, blockNumber: p.blockNumber, updatedAt: p.updatedAt } : {}),
      };
    });

    return {
      wallet: w,
      profile: profile
        ? { preferences: profile.preferences ?? {}, preferencesUpdatedAt: profile.preferencesUpdatedAt ?? null, createdAt: profile.createdAt }
        : null,
      membership: member ? { firstSeenAt: member.sinceMs, source: member.source } : null,
      positions,
      intents: intents.map((i) => ({
        id: i._id,
        chainId: i.chainId,
        txHash: i.txHash,
        kind: i.kind,
        ...(i.page ? { page: i.page } : {}),
        status: i.status,
        submittedAt: i.submittedAt,
        ...(i.blockNumber === undefined ? {} : { blockNumber: i.blockNumber }),
        ...(i.finalizedAt === undefined ? {} : { finalizedAt: i.finalizedAt }),
      })),
      debtEvents: debtEvents.map(debtEventOf),
      loopExecutions: loopExecutions.map(loopExecutionOf),
      notifications: {
        latest: notifications.map((n) => ({
          id: n._id,
          category: n.category,
          kind: n.kind,
          title: n.title,
          body: n.body,
          ...(n.href ? { href: n.href } : {}),
          createdAt: n.createdAt,
          read: n.readAt !== undefined,
        })),
        unreadCount: unread.length,
      },
      rewards: {
        earnedPoints: balance.earned,
        tenurePoints: balance.tenure,
        questPoints: balance.questPoints,
        feePoints: balance.feePoints,
        redeemedPoints: balance.redeemed,
        availablePoints: balance.available,
        completedQuests: balance.totals?.questIds ?? [],
        activeRedemptions: redemptions
          .slice(0, REDEMPTIONS_MAX)
          .map((r) => ({ bps: r.bps, startsAt: r.startsAt, endsAt: r.endsAt }))
          .sort((a, b) => a.endsAt - b.endsAt),
      },
      referrals: { code: referralCode?.code ?? null, invited: referralTotals?.invited ?? 0, active: referralTotals?.active ?? 0 },
      pinnedMarkets: pinned.map((p) => ({ scope: p.scope, slug: p.slug, pinnedAt: p.pinnedAt })).sort((a, b) => b.pinnedAt - a.pinnedAt),
      askAIThreads: threads.map((t) => ({ threadId: t.threadId, title: t.title, createdAt: t.createdAt, updatedAt: t.updatedAt })),
      supportRequests: support.map((s) => ({
        id: s._id,
        category: s.category,
        ...(s.categoryLabel ? { categoryLabel: s.categoryLabel } : {}),
        topic: s.topic,
        ...(s.topicLabel ? { topicLabel: s.topicLabel } : {}),
        message: s.message,
        status: s.status,
        createdAt: s.createdAt,
      })),
    };
  },
});
