// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The scheduled pull (README, "Scheduled pull"): checks the checkpoint hash over Convex's own RPC, requests signed
// export pages after it (the export client validates each), checks `toBlockHash` over the same RPC and applies it in
// one mutation, up to 20 pages a run; then the series pages after the series cursor. A hash mismatch stops the
// chain's import and rewinds to the newest stored checkpoint that still matches.

import { v } from "convex/values";
import { SERIES_SCHEMA_VERSION } from "@avana/services-common/series";
import { internal } from "../_generated/api";
import { type ActionCtx, internalAction, internalQuery } from "../_generated/server";
import { exportClient } from "../lib/exportClient.ts";
import { rpcClient } from "../lib/rpc.ts";

const PAGES_PER_RUN = 20;

export const history = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => (await ctx.db.query("ingestCheckpointHistory").withIndex("by_chain_block", (q) => q.eq("chainId", chainId)).collect()).reverse(),
});

async function rebuild(ctx: ActionCtx, chainId: number) {
  console.error(`ingest ${chainId}: checkpoint hash no longer matches RPC, rewinding`);
  const client = rpcClient(chainId);
  for (const h of await ctx.runQuery(internal.ingest.pull.history, { chainId })) {
    const block = await client.getBlock({ blockNumber: BigInt(h.throughBlock) });
    if (block.hash !== h.throughBlockHash) continue;
    for (;;) {
      const r = await ctx.runMutation(internal.ingest.apply.rewind, { chainId, throughBlock: h.throughBlock, throughBlockHash: h.throughBlockHash, batch: 200 });
      if (r.done) return;
    }
  }
  throw new Error(`ingest ${chainId}: no stored checkpoint matches RPC; rebuild from block 0 needed`);
}

export const pull = internalAction({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    // A chain without a deployments row is skipped (crons.ts), before its RPC variables are read.
    // The state is read once and again only after a page was applied: a run with nothing new is one query.
    const state = () => ctx.runQuery(internal.ingest.apply.state, { chainId });
    const first = await state();
    if (!first.deployment) return;
    let { checkpoint } = first;
    const client = rpcClient(chainId);
    const exp = exportClient();
    for (let i = 0; i < PAGES_PER_RUN; i++) {
      // The export first: a run with nothing new (most minutes) reads no block from the RPC at all.
      const page = await exp.pages(chainId, checkpoint ? BigInt(checkpoint.throughBlock) : null);
      if (!page) break;
      if (checkpoint) {
        const block = await client.getBlock({ blockNumber: BigInt(checkpoint.throughBlock) });
        if (block.hash !== checkpoint.throughBlockHash) return rebuild(ctx, chainId);
      }
      const tip = await client.getBlock({ blockNumber: BigInt(page.toBlock) });
      if (tip.hash !== page.toBlockHash) throw new Error(`ingest ${chainId}: toBlock ${page.toBlock} hash differs from RPC`);
      const { applied } = await ctx.runMutation(internal.ingest.apply.applyPage, { chainId, page });
      ({ checkpoint } = await state());
      if (!applied) break; // another run moved the checkpoint
    }
    // Series rows imported under another series schema version are re-imported from the first bucket.
    if (checkpoint && checkpoint.seriesSchemaVersion !== SERIES_SCHEMA_VERSION) {
      await ctx.runMutation(internal.ingest.apply.resetSeriesCursor, { chainId, version: SERIES_SCHEMA_VERSION });
      ({ checkpoint } = await state());
    }
    for (let i = 0; i < PAGES_PER_RUN; i++) {
      if (!checkpoint) return;
      const page = await exp.series(chainId, checkpoint.seriesThroughTime);
      if (!page) return;
      const { applied } = await ctx.runMutation(internal.ingest.apply.applySeriesPage, { chainId, page });
      if (!applied) return;
      ({ checkpoint } = await state());
    }
  },
});
