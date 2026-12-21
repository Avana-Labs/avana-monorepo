// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Public reads (markets, prices, assets, explorers) copied to Vercel Blob, one file per read: the web app takes them from
// the nearest Vercel edge (~25-30 ms) and opens no subscription for them. The files hold only what these public queries
// return to anyone. Without BLOB_READ_WRITE_TOKEN nothing is published.
//
// All files together are 650 KB, and most samples change none of them. A file is uploaded only when what it says
// changed; the small index file (the explorers copy) is uploaded after every sample and names each file's time, so a
// reader knows an unchanged file is as good as new (webapp/app/lib/convex/public-reads.ts).

import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { readMarketLists } from "./collateralMarkets.ts";
import { readClocks, readExplorers } from "./deployments.ts";
import { edgeSnapshotPath } from "./lib/edgeSnapshotPath";
import { shareReads } from "./lib/shareReads.ts";
import { readLoopMarkets } from "./loop.ts";
import { listVisuals, readMarketSnapshots } from "./markets.ts";
import { loadValues } from "./model.ts";
import { readPriceSnapshot } from "./prices.ts";
import { readBorrowCatalog } from "./wallet/positions.ts";

/** Seconds the edge may serve a copy before checking for a newer one (Blob's minimum). */
const EDGE_MAX_AGE_SECONDS = 60;
/** Blob's upload API (what @vercel/blob's `put` calls), here with fetch so Convex needs no package for it. */
const BLOB_API = "https://vercel.com/api/blob/";
const BLOB_API_VERSION = "13";

async function putPublic(token: string, pathname: string, body: string): Promise<void> {
  // A read-write token is vercel_blob_rw_<storeId>_<secret>.
  const storeId = token.split("_")[3] ?? "";
  const r = await fetch(`${BLOB_API}?${new URLSearchParams({ pathname })}`, {
    method: "PUT",
    body,
    headers: {
      authorization: `Bearer ${token}`,
      "x-api-version": BLOB_API_VERSION,
      "x-vercel-blob-store-id": storeId,
      "x-vercel-blob-access": "public",
      "x-content-type": "application/json",
      "x-add-random-suffix": "0",
      "x-allow-overwrite": "1",
      "x-cache-control-max-age": String(EDGE_MAX_AGE_SECONDS),
    },
  });
  if (!r.ok) throw new Error(`blob put ${pathname}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}

const INDEX = edgeSnapshotPath("deployments:explorers", {});
/** The files are looked at again after this long with no change on chain: prices of outside tokens, fees and rates move without one. */
const CHECK_EVERY_MS = 15 * 60_000;

/** Every published read, answered from one read of the tables. */
export const reads = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    shareReads(ctx);
    const lists = await readMarketLists(ctx, chainId);
    return {
      files: {
        [edgeSnapshotPath("markets:listMarketSnapshots", {})]: await readMarketSnapshots(ctx),
        [edgeSnapshotPath("markets:listMarketVisuals", {})]: listVisuals(await loadValues(ctx)),
        [edgeSnapshotPath("hubAssets:list", {})]: await ctx.db.query("hubAssets").collect(),
        [edgeSnapshotPath("loop:markets", {})]: await readLoopMarkets(ctx),
        [edgeSnapshotPath("prices:getPriceSnapshot", {})]: await readPriceSnapshot(ctx),
        [edgeSnapshotPath("wallet/positions:borrowCatalog", {})]: await readBorrowCatalog(ctx),
        [edgeSnapshotPath("collateralMarkets:listLite", {})]: lists.lite,
        [edgeSnapshotPath("collateralMarkets:listForWallet", { chainId })]: lists.wallet,
      } as Record<string, unknown>,
      explorers: await readExplorers(ctx),
      clocks: await readClocks(ctx),
    };
  },
});

export const published = internalQuery({ args: {}, handler: (ctx) => ctx.db.query("edgeCopies").withIndex("by_key", (q) => q.eq("key", "edge")).unique() });

/** Notes the uploaded files over the known ones and returns them all (two chains publish into one index). */
export const note = internalMutation({
  args: { files: v.array(v.object({ path: v.string(), hash: v.string(), at: v.number() })), config: v.any(), checkedAt: v.number() },
  handler: async (ctx, { files, config, checkedAt }) => {
    const existing = await ctx.db.query("edgeCopies").withIndex("by_key", (q) => q.eq("key", "edge")).unique();
    const merged = [...(existing?.files ?? []).filter((f) => !files.some((n) => n.path === f.path)), ...files];
    const row = { key: "edge" as const, files: merged, config, checkedAt };
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("edgeCopies", row);
    return merged;
  },
});

/** Fields that say when a value was read or checked, not what it is. */
const TIMES: ReadonlySet<string> = new Set(["updatedAt", "priceUpdatedAt", "blockNumber", "timestamp"]);

export async function contentHash(value: unknown): Promise<string> {
  const text = JSON.stringify(value, (key, x) => (TIMES.has(key) ? undefined : x)) ?? "";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const publish = internalAction({
  args: { chainId: v.number(), changed: v.optional(v.boolean()) },
  handler: async (ctx, { chainId, changed = true }) => {
    const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
    if (!token) return;
    const known = await ctx.runQuery(internal.edgeSnapshot.published, {});
    let files = known?.files ?? [];
    let config = known?.config as { explorers: unknown; also: Record<string, unknown> } | undefined;
    const now = Date.now();
    if (changed || !known || !config || now - known.checkedAt >= CHECK_EVERY_MS) {
      const [read, fees, rates] = await Promise.all([
        ctx.runQuery(internal.edgeSnapshot.reads, { chainId }),
        ctx.runQuery(api.frontendFee.getConfig, {}),
        ctx.runQuery(api.fx.getFxRates, {}),
      ]);
      const uploads = await Promise.allSettled(
        Object.entries(read.files).map(async ([path, value]) => {
          const hash = await contentHash(value);
          if (files.some((f) => f.path === path && f.hash === hash)) return null;
          const at = Date.now();
          await putPublic(token, path, JSON.stringify({ value: value ?? null, at }));
          return { path, hash, at };
        }),
      );
      const failed = uploads.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
      if (failed.length > 0) console.error(`edge snapshot: ${failed.length} files not written`, failed[0]!.reason);
      config = {
        explorers: read.explorers,
        also: {
          [edgeSnapshotPath("deployments:clocks", {})]: read.clocks,
          [edgeSnapshotPath("frontendFee:getConfig", {})]: fees,
          [edgeSnapshotPath("fx:getFxRates", {})]: rates,
        },
      };
      files = await ctx.runMutation(internal.edgeSnapshot.note, {
        files: uploads.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : [])),
        config,
        // A file that was not written is tried again at the next sample.
        checkedAt: failed.length > 0 ? 0 : now,
      });
    }
    // What every page needs and rarely changes travels in the index with the files' times, so a page reads all of it at
    // once and opens no subscription for it (webapp/app/lib/convex/edge-queries.ts CONFIG_READS).
    await putPublic(token, INDEX, JSON.stringify({
      value: config.explorers,
      at: Date.now(),
      also: { ...config.also, [edgeSnapshotPath("prices:getPriceStatus", {})]: await ctx.runQuery(api.prices.getPriceStatus, {}) },
      files: Object.fromEntries(files.map((f) => [f.path, f.at])),
    }));
  },
});
