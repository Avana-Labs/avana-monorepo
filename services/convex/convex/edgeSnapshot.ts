// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Public reads (markets, prices, assets, explorers) copied to Vercel Blob after each current-value sample, one file per
// read, so the web app paints them from the nearest Vercel edge (~25-30 ms) before Convex's live subscription answers.
// The files hold only what these public queries return to anyone. Without BLOB_READ_WRITE_TOKEN nothing is published.

import { v } from "convex/values";
import { api } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { edgeSnapshotPath } from "./lib/edgeSnapshotPath";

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
      ["wallet/positions:borrowCatalog", {}, () => ctx.runQuery(api.wallet.positions.borrowCatalog, {})],
      ["collateralMarkets:listLite", {}, () => ctx.runQuery(api.collateralMarkets.listLite, {})],
      ["collateralMarkets:listForWallet", { chainId }, () => ctx.runQuery(api.collateralMarkets.listForWallet, { chainId })],
    ];
    // What every page needs and rarely changes travels in the explorers copy, so a page reads all of it at once and opens
    // no subscription for it (webapp/app/lib/convex/edge-queries.ts CONFIG_READS).
    const config: [string, () => Promise<unknown>][] = [
      ["deployments:clocks", () => ctx.runQuery(api.deployments.clocks, {})],
      ["frontendFee:getConfig", () => ctx.runQuery(api.frontendFee.getConfig, {})],
      ["fx:getFxRates", () => ctx.runQuery(api.fx.getFxRates, {})],
    ];
    const also = async () => {
      const answers = await Promise.allSettled(config.map(([, read]) => read()));
      return Object.fromEntries(config.flatMap(([name], i) => {
        const answer = answers[i]!;
        return answer.status === "fulfilled" ? [[edgeSnapshotPath(name, {}), answer.value ?? null]] : [];
      }));
    };
    const results = await Promise.allSettled(
      reads.map(async ([name, args, read]) => {
        const body = JSON.stringify({ value: (await read()) ?? null, at: Date.now(), ...(name === "deployments:explorers" ? { also: await also() } : {}) });
        await putPublic(token, edgeSnapshotPath(name, args), body);
      }),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed) console.error(`edge snapshot: ${failed} of ${reads.length} files not written`, (results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason);
  },
});
