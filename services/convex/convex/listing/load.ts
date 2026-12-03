// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Loads a listing's metadata once its AccessManager operation executes: fetches `<LISTING_CONTENT_URL>/<hash>.json`,
// checks that keccak256 of the bytes equals the operation's metadata hash and stores every entry. A missing file means the
// operation carried no metadata; a file that fails the hash or the structure check is refused and recorded.

import { v } from "convex/values";
import { requireEnv } from "@avana/services-common/env";
import { internal } from "../_generated/api";
import { internalAction, internalQuery } from "../_generated/server";
import { MetadataRejected, parseMetadata } from "../lib/metadata.ts";

/** Refresh chart history after a listing, with the time-based cache as a fallback. */
async function revalidateMarketHistory() {
  const origin = process.env.MARKET_HISTORY_WEBAPP_ORIGIN;
  const secret = process.env.MARKET_HISTORY_REVALIDATION_SECRET;
  if (!origin || !secret) return;
  try {
    const response = await fetch(new URL("/api/internal/revalidate-market-history", origin), {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) console.warn(`market history revalidation returned ${response.status}`);
  } catch {
    console.warn("market history revalidation unavailable");
  }
}

/** Invalidates public market caches after finalized listing events are imported. */
export const revalidate = internalAction({
  args: {},
  handler: async () => revalidateMarketHistory(),
});

export const operation = internalQuery({
  args: { chainId: v.number(), operationId: v.string() },
  handler: async (ctx, a) => ctx.db.query("listingOperations").withIndex("by_op", (q) => q.eq("chainId", a.chainId).eq("operationId", a.operationId)).unique(),
});

export const loadMetadata = internalAction({
  args: { chainId: v.number(), operationId: v.string() },
  handler: async (ctx, { chainId, operationId }): Promise<void> => {
    const op = await ctx.runQuery(internal.listing.load.operation, { chainId, operationId });
    if (!op || op.status !== "executed") return;
    const res = await fetch(`${requireEnv(process.env, "LISTING_CONTENT_URL").replace(/\/$/, "")}/${op.salt}.json`);
    if (res.status === 404) {
      await ctx.runMutation(internal.listing.store.mark, { chainId, operationId, status: "noMetadata" });
      return;
    }
    if (!res.ok) throw new Error(`listing content for ${op.salt} answered ${res.status}`);
    try {
      const file = parseMetadata(new Uint8Array(await res.arrayBuffer()), op.salt, chainId);
      await ctx.runMutation(internal.listing.store.store, { chainId, operationId, contentHash: op.salt, entries: file.entries });
      await revalidateMarketHistory();
    } catch (e) {
      if (!(e instanceof MetadataRejected)) throw e;
      console.error(`listing ${operationId}: ${e.message}`);
      await ctx.runMutation(internal.listing.store.mark, { chainId, operationId, status: "rejected", error: e.message });
    }
  },
});
