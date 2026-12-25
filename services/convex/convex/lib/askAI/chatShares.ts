// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { MutationCtx, QueryCtx } from "../../_generated/server"

type Ctx = QueryCtx | MutationCtx

/** A link's secret part: 24 random bytes (192 bits) in hex. */
export function newShareToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export const liveShareOf = async (ctx: Ctx, threadId: string) =>
  await ctx.db
    .query("askAIShares")
    .withIndex("by_thread_stopped", (q) => q.eq("threadId", threadId).eq("stoppedAt", undefined))
    .first()

export async function stopSharesOf(ctx: MutationCtx, threadId: string, now = Date.now()) {
  const shares = await ctx.db
    .query("askAIShares")
    .withIndex("by_thread_stopped", (q) => q.eq("threadId", threadId).eq("stoppedAt", undefined))
    .collect()
  for (const share of shares) await ctx.db.patch(share._id, { stoppedAt: now, updatedAt: now })
  return shares.length
}

/** A guest's links go with their chats to the wallet that signs in, at most `limit` a call. */
export async function claimGuestShares(ctx: MutationCtx, guestSubject: string, wallet: string, limit: number) {
  const shares = await ctx.db
    .query("askAIShares")
    .withIndex("by_owner_stopped", (q) => q.eq("ownerSubject", guestSubject))
    .take(limit)
  for (const row of shares) await ctx.db.patch(row._id, { ownerSubject: wallet })
  return shares.length
}
