// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Web Push for a wallet's notifications. `publicKey` gives the app the VAPID key it subscribes with (null while push is
// not configured); `subscribe` and `unsubscribe` store and remove a browser's subscription for the signed-in wallet.
// `send` (scheduled by lib/notifications.ts) posts the notification's title and body, in the wallet's saved app
// language (lib/notificationText.ts), to each subscription of the wallet (lib/webPush.ts) and removes a subscription the push service no longer knows (404 or 410). Without
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT nothing is sent.

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { internalAction, internalMutation, internalQuery, mutation, query } from "../_generated/server";
import { codedError } from "../codedError";
import { shortWallet } from "../lib/format.ts";
import { notificationInLanguage } from "../lib/notifications.ts";
import { base64UrlDecode, isP256Point, pushRequest } from "../lib/webPush.ts";
import { consumeWriteBudget } from "../writeRateLimit";
import { requireWalletSession } from "../walletAuth";

/** Browsers a wallet may register; the oldest goes when a new one exceeds it. */
const MAX_SUBSCRIPTIONS = 10;

function vapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

/** The VAPID public key (base64url) the app passes to `pushManager.subscribe`; null while push is off. */
export const publicKey = query({
  args: {},
  handler: async (): Promise<string | null> => process.env.VAPID_PUBLIC_KEY?.trim() || null,
});

/**
 * The browsers' push services: Google (Chrome, Edge on Android, Opera, Brave, Samsung), Mozilla, Apple and Microsoft
 * (Edge on Windows). A subscription is accepted, and posted to, only on one of these hosts or a name under it: any
 * other endpoint made our server call an address of the wallet's choosing.
 */
const PUSH_SERVICE_HOSTS = ["fcm.googleapis.com", "jmt17.google.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];

/** Whether the endpoint is a browser push service's, over https on its normal port. */
export function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return false;
  return PUSH_SERVICE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

function checkSubscription(endpoint: string, p256dh: string, auth: string): void {
  if (endpoint.length > 1024 || !isPushServiceEndpoint(endpoint)) throw codedError("INVALID_SUBSCRIPTION: endpoint");
  const valid = (s: string, check: (b: Uint8Array) => boolean) => {
    if (s.length > 200 || !/^[A-Za-z0-9_-]+=*$/.test(s)) return false;
    try {
      return check(base64UrlDecode(s));
    } catch {
      return false;
    }
  };
  if (!valid(p256dh, isP256Point)) throw codedError("INVALID_SUBSCRIPTION: p256dh");
  if (!valid(auth, (b) => b.length === 16)) throw codedError("INVALID_SUBSCRIPTION: auth");
}

/** Stores the browser's subscription for the wallet; an endpoint already stored moves to this wallet with the new keys. */
export const subscribe = mutation({
  args: { wallet: v.string(), endpoint: v.string(), p256dh: v.string(), auth: v.string() },
  handler: async (ctx, { wallet, endpoint, p256dh, auth }): Promise<{ subscribed: true }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    checkSubscription(endpoint, p256dh, auth);
    const now = Date.now();
    const existing = await ctx.db.query("pushSubscriptions").withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint)).first();
    if (existing) {
      await ctx.db.patch(existing._id, { wallet: w, p256dh, auth, createdAt: now });
    } else {
      await ctx.db.insert("pushSubscriptions", { wallet: w, endpoint, p256dh, auth, createdAt: now });
    }
    const mine = await ctx.db.query("pushSubscriptions").withIndex("by_wallet", (q) => q.eq("wallet", w)).collect();
    for (const old of mine.sort((a, b) => b.createdAt - a.createdAt).slice(MAX_SUBSCRIPTIONS)) await ctx.db.delete(old._id);
    return { subscribed: true };
  },
});

/** Removes the wallet's subscription for this endpoint, if it has one. */
export const unsubscribe = mutation({
  args: { wallet: v.string(), endpoint: v.string() },
  handler: async (ctx, { wallet, endpoint }): Promise<{ removed: boolean }> => {
    const w = await requireWalletSession(ctx, wallet);
    await consumeWriteBudget(ctx, `wallet:${w}`);
    const row = await ctx.db.query("pushSubscriptions").withIndex("by_endpoint", (q) => q.eq("endpoint", endpoint)).first();
    if (!row || row.wallet !== w) return { removed: false };
    await ctx.db.delete(row._id);
    return { removed: true };
  },
});

type PushTarget = { notification: Doc<"notifications">; subscriptions: Doc<"pushSubscriptions">[]; language?: string };

/** The notification, the wallet's subscriptions and its saved app language for one send. */
export const target = internalQuery({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }): Promise<PushTarget | null> => {
    const notification = await ctx.db.get(notificationId);
    if (!notification) return null;
    const subscriptions = await ctx.db.query("pushSubscriptions").withIndex("by_wallet", (q) => q.eq("wallet", notification.wallet)).take(MAX_SUBSCRIPTIONS);
    const profile = await ctx.db.query("walletProfiles").withIndex("by_wallet", (q) => q.eq("wallet", notification.wallet)).unique();
    const language = profile?.preferences?.language;
    return { notification, subscriptions, ...(language ? { language } : {}) };
  },
});

/** What one push carries: the title and body in the wallet's language, the category, the app path and the id. */
export function pushPayload(n: Pick<Doc<"notifications">, "_id" | "title" | "body" | "category" | "href">, language: string | undefined): string {
  const { title, body } = notificationInLanguage(n, language);
  return JSON.stringify({ title, body, category: n.category, ...(n.href ? { href: n.href } : {}), id: n._id });
}

export const removeSubscription = internalMutation({
  args: { id: v.id("pushSubscriptions") },
  handler: async (ctx, { id }): Promise<void> => {
    if (await ctx.db.get(id)) await ctx.db.delete(id);
  },
});

/** Posts one notification to each subscription of its wallet. */
export const send = internalAction({
  args: { notificationId: v.id("notifications") },
  handler: async (ctx, { notificationId }): Promise<{ sent: number; removed: number }> => {
    const vapid = vapidConfig();
    if (!vapid) return { sent: 0, removed: 0 };
    const found: PushTarget | null = await ctx.runQuery(internal.wallet.push.target, { notificationId });
    if (!found) return { sent: 0, removed: 0 };
    const { notification: n, subscriptions } = found;
    const payload = pushPayload(n, found.language);
    let sent = 0;
    const gone: Id<"pushSubscriptions">[] = [];
    await Promise.all(
      subscriptions.map(async (s) => {
        // Stored before only push services were accepted.
        if (!isPushServiceEndpoint(s.endpoint)) return void gone.push(s._id);
        try {
          const { url, init } = await pushRequest(s, payload, vapid);
          const res = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
          if (res.status === 404 || res.status === 410) gone.push(s._id);
          else if (res.ok) sent++;
          else console.warn(`push ${res.status} for a subscription of ${shortWallet(n.wallet)}`);
        } catch (e) {
          console.warn(`push failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }),
    );
    for (const id of gone) await ctx.runMutation(internal.wallet.push.removeSubscription, { id });
    return { sent, removed: gone.length };
  },
});
