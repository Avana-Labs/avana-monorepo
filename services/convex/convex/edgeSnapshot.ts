"use node";
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Public reads (markets, prices, assets, explorers) copied to Vercel Blob after each current-value sample, one file per
// read, so the web app paints them from the nearest Vercel edge (~25-30 ms) before Convex's live subscription answers.
// The files hold only what these public queries return to anyone. Without BLOB_READ_WRITE_TOKEN nothing is published.

import { put } from "@vercel/blob";
import { v } from "convex/values";
import { api } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { edgeSnapshotPath } from "./lib/edgeSnapshotPath";

/** Seconds the edge may serve a copy before checking for a newer one (Blob's minimum). */
const EDGE_MAX_AGE_SECONDS = 60;

export const publish = internalAction({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const token = process.env.BLOB_READ_WRITE_TOKEN?.trim();
    if (!token) return;
    const reads: [string, Record<string, unknown>, () => Promise<unknown>][] = [
      ["markets:listMarketSnapshots", {}, () => ctx.runQuery(api.markets.listMarketSnapshots, {})],
      ["hubAssets:list", {}, () => ctx.runQuery(api.hubAssets.list, {})],
      ["loop:markets", {}, () => ctx.runQuery(api.loop.markets, {})],
      ["deployments:explorers", {}, () => ctx.runQuery(api.deployments.explorers, {})],
      ["prices:getPriceSnapshot", {}, () => ctx.runQuery(api.prices.getPriceSnapshot, {})],
      ["prices:getPriceStatus", {}, () => ctx.runQuery(api.prices.getPriceStatus, {})],
      ["collateralMarkets:listLite", {}, () => ctx.runQuery(api.collateralMarkets.listLite, {})],
      ["collateralMarkets:listForWallet", { chainId }, () => ctx.runQuery(api.collateralMarkets.listForWallet, { chainId })],
    ];
    const results = await Promise.allSettled(
      reads.map(async ([name, args, read]) => {
        const body = JSON.stringify({ value: (await read()) ?? null, at: Date.now() });
        await put(edgeSnapshotPath(name, args), body, {
          access: "public",
          token,
          addRandomSuffix: false,
          allowOverwrite: true,
          contentType: "application/json",
          cacheControlMaxAge: EDGE_MAX_AGE_SECONDS,
        });
      }),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.error(`edge snapshot: ${failed} of ${reads.length} files not written`, (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason);
  },
});
