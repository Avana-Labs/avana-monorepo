// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Alerts written to a wallet's notifications outside a transaction of its own:
//
// - Health: the keeper posts, after each pass, the accounts below a health factor of 2 (`POST /keeper/v1/health`,
//   http.ts). An account crossing below the wallet's `healthFactorBelow` notifies once (`health`), and once more below
//   1.05 (`liquidation-risk`); each re-arms only after the account recovers 0.1 above its threshold. An account the
//   keeper no longer reports is at 2 or more and re-arms. A long report comes in pages, each covering a stretch of the
//   accounts in order (`HealthRange`), so a page alone says which of its accounts recovered and a lost page changes
//   nothing outside its own stretch.
// - Rate changes: every 10 minutes, a Hub asset whose supply or borrow rate moved at least 1 percentage point, or 20%
//   of itself, since the last notification about it notifies the wallets supplying or borrowing it, at most once per
//   asset side every 6 hours.
// - Rewards ready: a daily sweep catches wallets whose tenure points alone reached a redemption step (awards and
//   redemptions check on their own, lib/redemption.ts).

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { notify } from "./lib/notifications.ts";
import { checkRewardsReady } from "./lib/redemption.ts";
import { type AlertSettings, alertSettingsFor, positionAlertBelow } from "./lib/preferences.ts";
import { type HealthRange, type HealthReport, healthAccountKey } from "./lib/keeperHealth.ts";
import { tryNormalizeWallet } from "./lib/wallet.ts";

/** Below this health factor a liquidation is near. */
export const LIQUIDATION_RISK_HF = 1.05;
/** How far above its threshold an account must recover before the alert re-arms. */
export const HEALTH_REARM_MARGIN = 0.1;
/** Accounts one keeper post may carry; a longer report comes as several posts. */
export const MAX_HEALTH_ACCOUNTS = 2_000;
/** Accounts one mutation applies: each costs a handful of reads, and a mutation may do 4,096. */
export const HEALTH_PAGE = 200;

const WAD = 10n ** 18n;
const ADDRESS = /^0x[0-9a-f]{40}$/;

/** A wad health factor as a number (4 decimals kept); null for a malformed value. */
export function healthFactorOf(wad: string): number | null {
  if (!/^\d{1,78}$/.test(wad)) return null;
  const x = BigInt(wad);
  return Number(x / WAD) + Number(((x % WAD) * 10_000n) / WAD) / 10_000;
}

export interface HealthState {
  readonly healthNotified: boolean;
  readonly riskNotified: boolean;
}

/** The next alert state of an account at health factor `hf`, and which alerts to send. */
export function nextHealthState(prev: HealthState, hf: number, threshold: number): HealthState & { notifyHealth: boolean; notifyRisk: boolean } {
  let { healthNotified, riskNotified } = prev;
  let notifyHealth = false;
  let notifyRisk = false;
  if (hf < threshold) {
    if (!healthNotified) notifyHealth = true;
    healthNotified = true;
  } else if (hf >= threshold + HEALTH_REARM_MARGIN) healthNotified = false;
  if (hf < LIQUIDATION_RISK_HF) {
    if (!riskNotified) notifyRisk = true;
    riskNotified = true;
  } else if (hf >= LIQUIDATION_RISK_HF + HEALTH_REARM_MARGIN) riskNotified = false;
  return { healthNotified, riskNotified, notifyHealth, notifyRisk };
}

/** The key a Borrow account's per-position alert level is saved under (the drawer's Things to watch). */
export const healthPositionKey = (chainId: number, spoke: string, proxy: string) => `${chainId}:${spoke.toLowerCase()}:${proxy.toLowerCase()}`;

const fmt = (hf: number) => hf.toFixed(2);

export const healthAccount = v.object({ spoke: v.string(), proxy: v.string(), healthFactorWad: v.string() });

/** A report as the mutations that apply it: the accounts in order, `HEALTH_PAGE` each, their ranges covering its own. */
export function healthPages(report: HealthReport): HealthReport[] {
  const accounts = [...report.accounts].sort((a, b) => (healthAccountKey(a) < healthAccountKey(b) ? -1 : 1));
  const pages: HealthReport[] = [];
  let after = report.range?.after;
  for (let at = 0; at === 0 || at < accounts.length; at += HEALTH_PAGE) {
    const page = accounts.slice(at, at + HEALTH_PAGE);
    const through = at + HEALTH_PAGE < accounts.length ? healthAccountKey(page.at(-1)!) : report.range?.through;
    pages.push({ chainId: report.chainId, block: report.block, accounts: page, range: { ...(after ? { after } : {}), ...(through ? { through } : {}) } });
    after = through;
  }
  return pages;
}

/** The chain's watched accounts after `range.after` and up to `range.through`, in the order of `healthAccountKey`. */
async function watchedIn(ctx: MutationCtx, chainId: number, range: HealthRange): Promise<Doc<"healthWatch">[]> {
  const [fromSpoke, fromProxy] = (range.after ?? ":").split(":") as [string, string];
  const [toSpoke, toProxy] = range.through ? (range.through.split(":") as [string, string]) : [null, null];
  const rows = ctx.db.query("healthWatch");
  // An index range moves in one field: the first Spoke's end, the Spokes between, then the last Spoke's start.
  if (fromSpoke === toSpoke)
    return await rows.withIndex("by_account", (q) => q.eq("chainId", chainId).eq("spoke", fromSpoke).gt("proxy", fromProxy).lte("proxy", toProxy!)).collect();
  const first = await rows.withIndex("by_account", (q) => q.eq("chainId", chainId).eq("spoke", fromSpoke).gt("proxy", fromProxy)).collect();
  const between = await ctx.db
    .query("healthWatch")
    .withIndex("by_account", (q) => (toSpoke === null ? q.eq("chainId", chainId).gt("spoke", fromSpoke) : q.eq("chainId", chainId).gt("spoke", fromSpoke).lt("spoke", toSpoke)))
    .collect();
  if (toSpoke === null) return [...first, ...between];
  const last = await ctx.db.query("healthWatch").withIndex("by_account", (q) => q.eq("chainId", chainId).eq("spoke", toSpoke).lte("proxy", toProxy)).collect();
  return [...first, ...between, ...last];
}

/** Applies one page of a keeper report: the accounts of `chainId` below 2 at `block`, every one there is in `range`. */
export const applyHealth = internalMutation({
  args: {
    chainId: v.number(),
    block: v.string(),
    accounts: v.array(healthAccount),
    /** The stretch of accounts the page covers; absent, all of the chain's. */
    range: v.optional(v.object({ after: v.optional(v.string()), through: v.optional(v.string()) })),
  },
  handler: async (ctx, { chainId, block, accounts, range }): Promise<{ accounts: number; notified: number }> => {
    if (accounts.length > HEALTH_PAGE) throw new Error("too many accounts");
    const now = Date.now();
    const settings = new Map<string, AlertSettings>();
    // The account's own alert level when the wallet set one in the drawer, else the wallet's.
    const thresholdOf = async (wallet: string, key: string) => {
      let s = settings.get(wallet);
      if (!s) {
        const profile = await ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", wallet)).unique();
        s = alertSettingsFor(profile);
        settings.set(wallet, s);
      }
      return positionAlertBelow(s, key);
    };
    const reported = new Set<string>();
    let notified = 0;
    for (const a of accounts) {
      const spoke = a.spoke.toLowerCase();
      const proxy = a.proxy.toLowerCase();
      const hf = healthFactorOf(a.healthFactorWad);
      if (!ADDRESS.test(spoke) || !ADDRESS.test(proxy) || hf === null) continue;
      reported.add(`${spoke}:${proxy}`);
      const account = await ctx.db.query("accounts").withIndex("by_key", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("proxy", proxy)).unique();
      const wallet = account ? tryNormalizeWallet(account.wallet) : null;
      if (!account || !wallet) continue;
      const row = await ctx.db.query("healthWatch").withIndex("by_account", (q) => q.eq("chainId", chainId).eq("spoke", spoke).eq("proxy", proxy)).unique();
      const next = nextHealthState(row ?? { healthNotified: false, riskNotified: false }, hf, await thresholdOf(wallet, healthPositionKey(chainId, spoke, proxy)));
      if (next.notifyHealth) {
        const id = await notify(ctx, {
          wallet,
          category: "positions",
          kind: "health",
          title: "Health factor is low",
          body: `A borrow position's health factor fell to ${fmt(hf)}, below your alert level of ${fmt(await thresholdOf(wallet, healthPositionKey(chainId, spoke, proxy)))}. Repay or add collateral to lower the risk of liquidation.`,
          href: "/portfolio",
          dedupeKey: `health:${chainId}:${spoke}:${proxy}:${block}`,
          at: now,
        });
        if (id) notified++;
      }
      if (next.notifyRisk) {
        const id = await notify(ctx, {
          wallet,
          category: "positions",
          kind: "liquidation-risk",
          title: "Liquidation risk",
          body: `A borrow position's health factor is ${fmt(hf)}. At 1.00 it can be liquidated. Repay or add collateral now.`,
          href: "/portfolio",
          dedupeKey: `liquidation-risk:${chainId}:${spoke}:${proxy}:${block}`,
          at: now,
        });
        if (id) notified++;
      }
      await saveHealthRow(ctx, row, { chainId, spoke, proxy, wallet, healthFactor: hf, healthNotified: next.healthNotified, riskNotified: next.riskNotified, block, updatedAt: now });
    }
    // Accounts left out of the report are at a health factor of 2 or more: both alerts re-arm.
    for (const row of await watchedIn(ctx, chainId, range ?? {})) {
      if (!reported.has(`${row.spoke}:${row.proxy}`)) await ctx.db.delete(row._id);
    }
    return { accounts: accounts.length, notified };
  },
});

/** Writes the account's alert state. A row whose flags and wallet are unchanged is left as it is, so a keeper report
 *  that changes nothing writes nothing; its `healthFactor` and `block` are those of the last change. */
async function saveHealthRow(ctx: MutationCtx, row: Doc<"healthWatch"> | null, next: Omit<Doc<"healthWatch">, "_id" | "_creationTime">): Promise<void> {
  if (!next.healthNotified && !next.riskNotified) {
    if (row) await ctx.db.delete(row._id);
    return;
  }
  if (row && row.healthNotified === next.healthNotified && row.riskNotified === next.riskNotified && row.wallet === next.wallet) return;
  if (row) await ctx.db.patch(row._id, next);
  else await ctx.db.insert("healthWatch", next);
}

/** A move of at least this many percentage points notifies. */
export const RATE_MOVE_PP = 1;
/** Or a move of at least this share of the previous rate. */
export const RATE_MOVE_RELATIVE = 0.2;
/** One rate notification per asset side in this window. */
export const RATE_NOTIFY_EVERY_MS = 6 * 60 * 60 * 1000;
/** Share balances (and so wallets at most) one scheduled notification batch reads and writes, to stay well inside a mutation's read and write limits. */
export const RATE_NOTIFY_BATCH = 200;

const rateNotice = v.object({
  category: v.union(v.literal("earn"), v.literal("borrow")),
  title: v.string(),
  body: v.string(),
  href: v.string(),
  dedupeKey: v.string(),
  at: v.number(),
});

/** One batch of a rate-change notification (scheduled by `scanRates`). */
export const notifyRateBatch = internalMutation({
  args: { wallets: v.array(v.string()), notice: rateNotice },
  handler: async (ctx, { wallets, notice }): Promise<{ notified: number }> => {
    let notified = 0;
    for (const wallet of wallets.slice(0, RATE_NOTIFY_BATCH)) {
      if (await notify(ctx, { wallet, kind: "rate-change", ...notice })) notified++;
    }
    return { notified };
  },
});

/** A RAY rate as a percentage. */
export function ratePctOf(ray: string): number | null {
  if (!/^\d{1,78}$/.test(ray)) return null;
  return Number((BigInt(ray) * 1_000_000n) / 10n ** 27n) / 10_000;
}

/** Whether a rate moved enough from the last notified one. */
export function rateMoved(previous: number, current: number): boolean {
  const delta = Math.abs(current - previous);
  if (delta >= RATE_MOVE_PP) return true;
  return previous > 0 && delta / previous >= RATE_MOVE_RELATIVE && delta >= 0.01;
}

/** The reserves holding a side of a Hub asset: its Lend reserves for suppliers, the CDP reserves it backs for borrowers. */
async function reservesOf(ctx: MutationCtx, a: Doc<"hubAssets">, side: "supply" | "debt"): Promise<{ spoke: string; reserveId: string }[]> {
  return side === "supply"
    ? a.lendReserves.map((r) => ({ spoke: r.spoke, reserveId: r.reserveId }))
    : (await ctx.db.query("spokeReserves").withIndex("by_asset", (q) => q.eq("chainId", a.chainId).eq("hub", a.hub).eq("assetId", a.assetId)).collect()).map((r) => ({ spoke: r.spoke, reserveId: r.reserveId }));
}

/**
 * One page of a rate notification: the next `RATE_NOTIFY_BATCH` share balances of reserve `index`, each wallet with
 * shares notified (`notify` writes once per wallet and notice), then the next page, through every reserve.
 */
export const notifyRateHolders = internalMutation({
  args: {
    chainId: v.number(),
    side: v.union(v.literal("supply"), v.literal("debt")),
    reserves: v.array(v.object({ spoke: v.string(), reserveId: v.string() })),
    index: v.number(),
    cursor: v.union(v.string(), v.null()),
    notice: rateNotice,
  },
  handler: async (ctx, a): Promise<{ notified: number }> => {
    const r = a.reserves[a.index];
    if (!r) return { notified: 0 };
    const page = await ctx.db
      .query("shareBalances")
      .withIndex("by_reserve", (q) => q.eq("chainId", a.chainId).eq("spoke", r.spoke).eq("reserveId", r.reserveId).eq("side", a.side))
      .paginate({ cursor: a.cursor, numItems: RATE_NOTIFY_BATCH });
    let notified = 0;
    for (const wallet of new Set(page.page.filter((b) => /^[1-9]\d*$/.test(b.shares)).map((b) => b.holder))) {
      if (await notify(ctx, { wallet, kind: "rate-change", ...a.notice })) notified++;
    }
    const next = page.isDone ? { index: a.index + 1, cursor: null } : { index: a.index, cursor: page.continueCursor };
    if (next.index < a.reserves.length) await ctx.scheduler.runAfter(0, internal.alerts.notifyRateHolders, { ...a, ...next });
    return { notified };
  },
});

/** Every 10 minutes: compares each Hub asset's rates with the last notified ones and schedules the notification of
 *  every holder of a moved side (`notifyRateHolders`, a page of balances per scheduled mutation). `scheduled` counts
 *  the sides scheduled. */
export const scanRates = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ moved: number; scheduled: number }> => {
    const now = Date.now();
    let moved = 0;
    let scheduled = 0;
    for (const a of await ctx.db.query("hubAssets").collect()) {
      for (const side of ["supply", "debt"] as const) {
        const current = ratePctOf(side === "supply" ? a.supplyRateRay : a.drawnRateRay);
        if (current === null) continue;
        const key = `${a.chainId}:${a.hub}:${a.assetId}:${side}`;
        const row = await ctx.db.query("rateWatch").withIndex("by_key", (q) => q.eq("key", key)).unique();
        if (!row) {
          await ctx.db.insert("rateWatch", { key, ratePct: current, notifiedAt: 0, updatedAt: now });
          continue;
        }
        if (!rateMoved(row.ratePct, current) || now - row.notifiedAt < RATE_NOTIFY_EVERY_MS) continue;
        moved++;
        const symbol = (await ctx.db.query("marketContent").withIndex("by_key", (q) => q.eq("scope", "token").eq("chainId", a.chainId).eq("key", a.underlying)).unique())?.symbol ?? "Asset";
        const what = side === "supply" ? "supply rate" : "borrow rate";
        const direction = current > row.ratePct ? "rose" : "fell";
        const notice = {
          category: side === "supply" ? ("earn" as const) : ("borrow" as const),
          title: `${symbol} ${what} ${direction}`,
          body: `${symbol} ${what} ${direction} from ${row.ratePct.toFixed(2)}% to ${current.toFixed(2)}%.`,
          href: side === "supply" ? `/earn/assets/${a.slug}` : "/borrow",
          dedupeKey: `rate:${key}:${now}`,
          at: now,
        };
        const reserves = await reservesOf(ctx, a, side);
        if (reserves.length > 0) {
          await ctx.scheduler.runAfter(0, internal.alerts.notifyRateHolders, { chainId: a.chainId, side, reserves, index: 0, cursor: null, notice });
          scheduled++;
        }
        await ctx.db.patch(row._id, { ratePct: current, notifiedAt: now, updatedAt: now });
      }
    }
    return { moved, scheduled };
  },
});

/** Daily: re-checks each member's points against a redemption step, a page at a time (tenure points grow with time). */
export const sweepRewardsReady = internalMutation({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, { cursor }): Promise<{ checked: number; done: boolean }> => {
    const page = await ctx.db.query("memberships").paginate({ numItems: 100, cursor: cursor ?? null });
    const now = Date.now();
    for (const m of page.page) await checkRewardsReady(ctx, m.wallet, now);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.alerts.sweepRewardsReady, { cursor: page.continueCursor });
    return { checked: page.page.length, done: page.isDone };
  },
});
