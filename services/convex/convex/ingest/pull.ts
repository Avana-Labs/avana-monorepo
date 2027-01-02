// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The scheduled pull (README, "Scheduled pull"): checks the checkpoint hash over Convex's own RPC, requests signed export pages after it (the export client validates each), checks `toBlockHash` over the same RPC and applies it in one mutation, up to 20 pages a run; a block with more records than one page comes in parts, one mutation each, and a run that starts one goes on past 20 pages until it ends; then the series pages after the series cursor.

import { v } from "convex/values";
import type { ExportPage } from "@avana/services-common/export";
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

type Checkpoint = { readonly throughBlock: string; readonly throughBlockHash: string } | null;

/** Removes the applied parts of a split block whose hash changed, with everything derived from them: the logs above the checkpoint, which still matches RPC. */
async function dropParts(ctx: ActionCtx, chainId: number, checkpoint: Checkpoint) {
  console.error(`ingest ${chainId}: a split block changed while its parts were applied, removing them`);
  for (;;) {
    const r = await ctx.runMutation(internal.ingest.apply.rewind, { chainId, throughBlock: checkpoint?.throughBlock ?? "-1", throughBlockHash: checkpoint?.throughBlockHash ?? "", batch: 200 });
    if (r.done) return;
  }
}

export const pull = internalAction({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    // A chain without a deployments row is skipped (crons.ts), before its RPC variables are read.
    const state = () => ctx.runQuery(internal.ingest.apply.progress, { chainId });
    const first = await state();
    if (!first.listed) return;
    let { checkpoint } = first;
    const client = rpcClient(chainId);
    const exp = exportClient();
    // Inside a split block: its number and hash, and the last log applied. A run that stops inside one starts it again, and its applied parts are skipped.
    let part: { block: string; hash: string; logIndex: number } | null = null;
    for (let i = 0; i < PAGES_PER_RUN || part !== null; i++) {
      // The export first: a run with nothing new (most minutes) reads no block from the RPC at all.
      const page: ExportPage | null = part ? await exp.pages(chainId, BigInt(part.block), undefined, part.logIndex) : await exp.pages(chainId, checkpoint ? BigInt(checkpoint.throughBlock) : null);
      if (!page) break;
      if (checkpoint) {
        const block = await client.getBlock({ blockNumber: BigInt(checkpoint.throughBlock) });
        if (block.hash !== checkpoint.throughBlockHash) return rebuild(ctx, chainId);
      }
      const tip: { readonly hash: string | null } = await client.getBlock({ blockNumber: BigInt(page.toBlock) });
      if (tip.hash !== page.toBlockHash) throw new Error(`ingest ${chainId}: toBlock ${page.toBlock} hash differs from RPC`);
      const current = part;
      if (current) {
        // The split block keeps the hash its first part had, on Convex's RPC and in the page; otherwise its applied parts go and it starts again.
        const onChain = page.toBlock === current.block ? tip.hash : (await client.getBlock({ blockNumber: BigInt(current.block) })).hash;
        const listed = page.blocks.find((b) => b.number === current.block)?.hash;
        if (onChain !== current.hash || (listed !== undefined && listed !== current.hash)) {
          await dropParts(ctx, chainId, checkpoint);
          part = null;
          continue;
        }
      }
      const res = await ctx.runMutation(internal.ingest.apply.applyPage, { chainId, page, checkpoint: checkpoint?.throughBlock ?? null });
      if (res.stale) {
        await dropParts(ctx, chainId, checkpoint);
        continue;
      }
      ({ checkpoint } = await state());
      if (!res.applied) break; // another run moved the checkpoint
      const { throughBlock, throughLogIndex }: ExportPage["next"] = page.next;
      part = throughLogIndex === undefined ? null : { block: throughBlock, hash: page.toBlockHash, logIndex: throughLogIndex };
    }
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
