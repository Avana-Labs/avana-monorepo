// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// SIWE sessions. The web app's server verifies the SIWE signature, mints the session JWT with a random JWT ID and
// opens the session here; on logout it revokes it (or every session of the wallet). Convex keeps the SHA-256 of the
// JWT ID, never the token. A Convex JWT that carries the session's ID as its `sid` claim authorizes a per-wallet
// feature only while the session is open (`walletAuth.requireWalletSession`), so a logout takes effect before the
// short Convex JWT expires.
//
// The mutations are public because their only caller is the web app's server through an external Convex client; each
// requires `CONVEX_SESSION_SECRET`, compared in constant time, and fails closed when it is unset.

import { v } from "convex/values";
import { awardClientQuest } from "./lib/clientQuests.ts";
import { codedError } from "./codedError";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";

/** The longest session the server may open. */
export const MAX_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
/** The web server stamps a session as "now + 7 days" by its own clock; allow for the gap between its clock and this one. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const SESSION_ID = /^[0-9a-f]{64}$/;
const WALLET = /^0x[0-9a-f]{40}$/;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function checkSessionSecret(secret: string): void {
  const required = process.env.CONVEX_SESSION_SECRET;
  if (!required || required.length < 32 || !safeEqual(secret, required)) throw codedError("UNAUTHORIZED: session secret required");
}

/** Whether a session row authorizes requests at `now`. */
export function sessionActive(row: { expiresAt: number; revokedAt?: number } | null, now: number): boolean {
  return row !== null && row.revokedAt === undefined && row.expiresAt > now;
}

export const open = mutation({
  args: { secret: v.string(), sessionId: v.string(), wallet: v.string(), expiresAt: v.number() },
  handler: async (ctx, { secret, sessionId, wallet, expiresAt }) => {
    checkSessionSecret(secret);
    const w = wallet.toLowerCase();
    const now = Date.now();
    if (!SESSION_ID.test(sessionId)) throw codedError("INVALID_SESSION: sessionId is a lower-case SHA-256 hex digest");
    if (!WALLET.test(w)) throw codedError("INVALID_SESSION: wallet is a 20-byte address");
    if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + MAX_SESSION_MS + CLOCK_SKEW_MS) throw codedError("INVALID_SESSION: expiry must be within 7 days");
    // Signing in is how a wallet connects: it completes the "Connect your wallet" quest (once; a repeat awards nothing).
    await awardClientQuest(ctx, w, "connect-wallet", now);
    const existing = await ctx.db.query("siweSessions").withIndex("by_session", (q) => q.eq("sessionId", sessionId)).unique();
    if (existing) {
      if (existing.wallet !== w) throw codedError("INVALID_SESSION: session belongs to another wallet");
      return { opened: false };
    }
    await ctx.db.insert("siweSessions", { sessionId, wallet: w, issuedAt: now, expiresAt });
    return { opened: true };
  },
});

export const revoke = mutation({
  args: { secret: v.string(), sessionId: v.string() },
  handler: async (ctx, { secret, sessionId }) => {
    checkSessionSecret(secret);
    const row = await ctx.db.query("siweSessions").withIndex("by_session", (q) => q.eq("sessionId", sessionId)).unique();
    if (!row || row.revokedAt !== undefined) return { revoked: false };
    await ctx.db.patch(row._id, { revokedAt: Date.now() });
    return { revoked: true };
  },
});

/** "Sign out everywhere": revokes every open session of the wallet. */
export const revokeWallet = mutation({
  args: { secret: v.string(), sessionId: v.string() },
  handler: async (ctx, { secret, sessionId }) => {
    checkSessionSecret(secret);
    const now = Date.now();
    const request = await ctx.db.query("siweSessions").withIndex("by_session", (q) => q.eq("sessionId", sessionId)).unique();
    if (!request || !sessionActive(request, now)) return { active: false, revoked: 0 };
    let revoked = 0;
    for (const row of await ctx.db.query("siweSessions").withIndex("by_wallet", (q) => q.eq("wallet", request.wallet)).collect()) {
      if (!sessionActive(row, now)) continue;
      await ctx.db.patch(row._id, { revokedAt: now });
      revoked += 1;
    }
    return { active: true, revoked };
  },
});

/** For the server's cookie check: whether the session is open. */
export const status = query({
  args: { secret: v.string(), sessionId: v.string() },
  handler: async (ctx, { secret, sessionId }) => {
    checkSessionSecret(secret);
    const row = await ctx.db.query("siweSessions").withIndex("by_session", (q) => q.eq("sessionId", sessionId)).unique();
    return { active: sessionActive(row, Date.now()), wallet: row?.wallet ?? null, expiresAt: row?.expiresAt ?? null };
  },
});

const NONCE = /^[0-9a-f]{32}$/;

/** Records a nonce the verify route must consume. A second insert of the same nonce is refused. */
export const issueNonce = mutation({
  args: { secret: v.string(), nonce: v.string(), expiresAt: v.number() },
  handler: async (ctx, { secret, nonce, expiresAt }) => {
    checkSessionSecret(secret);
    const now = Date.now();
    if (!NONCE.test(nonce)) throw codedError("INVALID_NONCE: nonce is 32 hex chars");
    if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + 15 * 60 * 1000) {
      throw codedError("INVALID_NONCE: expiry must be within 15 minutes");
    }
    const existing = await ctx.db.query("siweNonces").withIndex("by_nonce", (q) => q.eq("nonce", nonce)).unique();
    if (existing) throw codedError("INVALID_NONCE: nonce already issued");
    await ctx.db.insert("siweNonces", { nonce, expiresAt });
    return { issued: true };
  },
});

/** Deletes a live nonce. A replay, an unknown nonce and an expired one all come back `consumed: false`. */
export const consumeNonce = mutation({
  args: { secret: v.string(), nonce: v.string() },
  handler: async (ctx, { secret, nonce }) => {
    checkSessionSecret(secret);
    const row = await ctx.db.query("siweNonces").withIndex("by_nonce", (q) => q.eq("nonce", nonce)).unique();
    if (!row || row.expiresAt <= Date.now()) return { consumed: false };
    await ctx.db.delete(row._id);
    return { consumed: true };
  },
});

const PRUNE_BATCH = 500;

/** Daily: deletes sessions expired more than a day ago and expired nonces, in bounded batches. A full batch schedules
 *  the next one, so a backlog (anyone can request nonces) is cleared the same day instead of growing. */
export const prune = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const cutoff = now - 24 * 60 * 60 * 1000;
    const old = await ctx.db.query("siweSessions").withIndex("by_expiry", (q) => q.lt("expiresAt", cutoff)).take(PRUNE_BATCH);
    for (const row of old) await ctx.db.delete(row._id);
    const nonces = await ctx.db.query("siweNonces").withIndex("by_expiry", (q) => q.lt("expiresAt", now)).take(PRUNE_BATCH);
    for (const row of nonces) await ctx.db.delete(row._id);
    if (old.length === PRUNE_BATCH || nonces.length === PRUNE_BATCH) await ctx.scheduler.runAfter(0, internal.siweSessions.prune, {});
    return { deleted: old.length + nonces.length };
  },
});
