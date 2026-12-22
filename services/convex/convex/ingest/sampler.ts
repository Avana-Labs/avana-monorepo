// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Current values: every 5 minutes per chain the sampler brings the rows the pages read (Hubs, Hub assets, Spoke slices,
// CDP debt reserves, markets, oracle details) up to the head block, with the gas price for the fee quote.
//
// A full read is 5,800 views and 3 MB of requests, and between two samples nearly all of them answer the same. So the
// sampler keeps every answer (`sampleAnswers`) and first asks the chain which of the contracts behind them logged
// anything since its last block. No log: the values stand, and the run ends with their time moved on (`chainGas`). A log
// ends the answers it changed (@avana/services-common/views changes.ts), only those are asked again, and only the rows
// that came out different are written. What no log announces is read on a clock: interest and the pools' token balances
// every 2 hours, every view once a day. The same clock is the safety net for a log that never arrives (a feed moved to
// another aggregator, a node that leaves one out): prices and totals are asked again every 6 hours whatever the logs
// say (757 KB of requests on Sepolia, 21 Dec 2026, against 1.5 MB for every view), so no figure outlives that; and a
// run whose logs can't be read, or that finds a log it acted on gone, asks every view. A market listed on chain appears once its release manifest is written
// (`deployments:setFromManifest`, which also makes the next run read everything); its content arrives with the listing
// metadata.

import { v } from "convex/values";
import { type PublicClient, parseAbi } from "viem";
import {
  type Answers,
  type ChainDeployment,
  type ContractCall,
  type ViewClient,
  RememberedViews,
  addressesOf,
  all,
  forgetAccrued,
  forgetAll,
  forgetChanged,
  forgetLive,
  isLiveView,
  packAnswers,
  readChainSnapshot,
  unpackAnswers,
  watchedOf,
} from "@avana/services-common/views";
import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "../_generated/server";
import { LOG_ADDRESSES, pinnedViews, rpcClient } from "../lib/rpc.ts";
import { readChainOracles, storeOracles } from "../oracle.ts";
import { refreshPoolBalances } from "../poolBalances.ts";
import { changedRows } from "./apply.ts";

const feedAbi = parseAbi([
  "function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)",
  "function decimals() view returns (uint8)",
  "function aggregator() view returns (address)",
]);

type Hex = `0x${string}`;

const FULL_EVERY_MS = 24 * 3_600_000;
const SLOW_EVERY_MS = 2 * 3_600_000;
const LIVE_EVERY_MS = 6 * 3_600_000;
/** Blocks read again at the next run: a reorg, or a node a few blocks behind the one that named the head. */
const OVERLAP = 10n;
/** Logs are not searched further back than this (a free node keeps about 9,000 blocks); every view is read instead. */
const MAX_GAP = 5_000n;
/** A Convex document holds 1 MiB. */
const PART_CHARS = 900_000;

/** The addresses the sampler reads, from the deployment row the manifest wrote. */
export function chainDeployment(d: Doc<"deployments">): ChainDeployment {
  const ZERO = "0x0000000000000000000000000000000000000000" as Hex;
  const riskModuleOf = new Map((d.integrations ?? []).map((x) => [x.integrationId, x.riskModule as Hex]));
  return {
    chainId: d.chainId,
    hubs: d.hubs.map((h) => ({ address: h.address as Hex, label: h.label, tier: h.tier })),
    lendSpokes: d.lendSpokes as Hex[],
    cdpSpokes: d.cdpSpokes.map((s) => ({ address: s.address as Hex, hub: (s.hub ?? ZERO) as Hex })),
    markets: (d.markets ?? []).flatMap((m) => {
      const riskModule = riskModuleOf.get(m.integrationId);
      return riskModule
        ? [{ ...m, marketId: BigInt(m.marketId), reserveId: BigInt(m.reserveId), riskModule, pool: m.pool as Hex, spoke: m.spoke as Hex, hub: m.hub as Hex, vaultToken: m.vaultToken as Hex, lpOracle: m.lpOracle as Hex, tokens: m.tokens as Hex[] }]
        : [];
    }),
    debtReserves: (d.debtReserves ?? []).map((r) => ({ spoke: r.spoke as Hex, reserveId: BigInt(r.reserveId), fixedPrice: r.fixedPrice })),
  };
}

/** Everything one sample writes, read through `views`. */
async function readAll(views: ViewClient, deployment: Doc<"deployments">, at: { blockNumber: bigint; timestamp: number }) {
  const snapshot = await readChainSnapshot(views, chainDeployment(deployment), at);
  const oracles = await readChainOracles(views, deployment, snapshot.hubAssets.flatMap((a) => a.lendReserves.map((r) => ({ spoke: r.spoke, reserveId: r.reserveId }))));
  const feed = deployment.nativeUsdFeed as Hex;
  const call = (functionName: string): ContractCall => ({ address: feed, abi: feedAbi, functionName });
  const [round, decimals] = (await all(views, [call("latestRoundData"), call("decimals")])) as [readonly bigint[], number];
  // Its logs come from its aggregator, remembered here so the feed is watched; a fixed source has none.
  await views.multicall([call("aggregator")]);
  const answer = round[1]!;
  const nativeUsd8 = decimals >= 8 ? answer / 10n ** BigInt(decimals - 8) : answer * 10n ** BigInt(8 - decimals);
  return { snapshot, oracles, nativeUsd8: nativeUsd8.toString() };
}

interface SeenLog {
  readonly id: string;
  readonly blockNumber: bigint;
  readonly address: string;
  readonly topics: readonly string[];
}

/** The logs of `addresses` in the blocks, in chain order. */
async function logsOf(client: PublicClient, addresses: readonly string[], fromBlock: bigint, toBlock: bigint): Promise<SeenLog[]> {
  const groups = Array.from({ length: Math.ceil(addresses.length / LOG_ADDRESSES) }, (_, i) => addresses.slice(i * LOG_ADDRESSES, (i + 1) * LOG_ADDRESSES));
  const found = (await Promise.all(groups.map((address) => client.getLogs({ address: address as Hex[], fromBlock, toBlock })))).flat();
  return found
    .sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex)
    .map((l) => ({ id: `${l.blockHash}:${l.logIndex}`, blockNumber: l.blockNumber, address: l.address, topics: l.topics }));
}

export const refresh = internalAction({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const { sample, listed } = await ctx.runQuery(internal.ingest.sampler.lastSample, { chainId });
    if (!listed) return;
    const client = rpcClient(chainId);
    const block = await client.getBlock({ blockTag: "latest" });
    const now = Date.now();
    const last = sample ? BigInt(sample.blockNumber) : 0n;
    // A node a little behind the last sample's has nothing to add; one far behind is another chain (a local reset).
    if (sample && block.number <= last && last - block.number < MAX_GAP) return;

    const due = !sample || now - sample.fullAt >= FULL_EVERY_MS || block.number < last || block.number - last > MAX_GAP;
    const slow = due || now - sample.slowAt >= SLOW_EVERY_MS;
    const recent = due
      ? []
      : await logsOf(client, sample.watched, last - OVERLAP + 1n, block.number).catch((e) => {
          console.error(`sampler ${chainId}: logs not read, reading every view instead`, e);
          return null;
        });
    const seen = new Set(sample?.seen);
    // A log acted on that is gone: its block was replaced, and nothing says what it changed back.
    const replaced = recent !== null && [...seen].some((id) => !recent.some((l) => l.id === id));
    // Without the logs nothing says what changed, a setting as much as a price, and the next run no longer reads the
    // blocks this one missed: every view is asked.
    const full = due || recent === null || replaced;
    // A sample from before `liveAt` existed counts from its last read of every view.
    const live = !full && now - (sample.liveAt ?? sample.fullAt) >= LIVE_EVERY_MS;
    const logs = full ? [] : recent!.filter((l) => !seen.has(l.id));

    let nativeUsd8 = sample?.nativeUsd8 ?? "0";
    let watched = sample?.watched ?? [];
    let changed = false;
    let complete = true;
    let bodies: { live: boolean; body: string }[] = [];
    if (full || slow || live || logs.length > 0) {
      const stored = await ctx.runQuery(internal.ingest.sampler.remembered, { chainId });
      const deployment = stored.deployment;
      if (!deployment) return;
      const dep = chainDeployment(deployment);
      const answers: Answers = new Map([...unpackAnswers(stored.live), ...unpackAnswers(stored.settings)]);
      const at = { blockNumber: block.number, timestamp: Number(block.timestamp) };
      // The rows as the last sample left them, made again from its answers: what the new ones are compared with.
      // The daily read writes every row whatever it remembers.
      const before = due ? null : await readAll(new RememberedViews(null, answers), deployment, at).catch(() => null);
      if (full) forgetAll(answers);
      else {
        forgetChanged(answers, logs, watchedOf(answers, dep));
        if (live) forgetLive(answers);
        if (slow) forgetAccrued(answers);
      }
      const views = new RememberedViews(pinnedViews(client, block.number), answers);
      const after = await readAll(views, deployment, at);
      if (views.asked > 0 || full) {
        const rows = before && changedRows(before.snapshot, after.snapshot);
        if (!rows || rows.length > 0) await ctx.runMutation(internal.ingest.apply.applySnapshot, { snapshot: after.snapshot, ...(rows ? { changed: rows } : {}) });
        // A failure here leaves the snapshot and the gas quote in place, and the next run reads everything.
        await storeOracles(ctx, chainId, block.number, after.oracles, before?.oracles ?? null).catch((e) => {
          console.error("oracle refresh failed", e);
          complete = false;
        });
        changed = !rows || rows.length > 0;
      }
      views.forgetUnused();
      watched = addressesOf(watchedOf(answers, dep));
      nativeUsd8 = after.nativeUsd8;
      const pack = (live: boolean) => packAnswers([...answers].filter(([key]) => isLiveView(key) === live));
      bodies = [{ live: true, body: pack(true) }, { live: false, body: pack(false) }].filter(({ live, body }) => body !== (live ? stored.live : stored.settings));
      if (slow) await refreshPoolBalances(ctx, client, deployment, block.number).catch((e) => console.error("pool balance refresh failed", e));
    }

    const priorityFeeWei = await client.estimateMaxPriorityFeePerGas();
    await ctx.runMutation(internal.ingest.sampler.saveSample, {
      sample: {
        chainId,
        blockNumber: block.number.toString(),
        watched,
        seen: (recent ?? []).filter((l) => l.blockNumber > block.number - OVERLAP).map((l) => l.id),
        nativeUsd8,
        fullAt: !complete ? 0 : due ? now : sample.fullAt,
        slowAt: slow ? now : sample!.slowAt,
        liveAt: full || live ? now : (sample!.liveAt ?? sample!.fullAt),
        updatedAt: now,
      },
      bodies,
    });
    await ctx.runMutation(internal.ingest.sampler.storeGas, {
      chainId,
      baseFeeWei: (block.baseFeePerGas ?? 0n).toString(),
      priorityFeeWei: priorityFeeWei.toString(),
      nativeUsd8,
      blockNumber: block.number.toString(),
      blockTime: Number(block.timestamp),
    });
    // The public reads copied to the Vercel edge, when they changed (edgeSnapshot.ts).
    await ctx.scheduler.runAfter(0, internal.edgeSnapshot.publish, { chainId, changed });
  },
});

export const lastSample = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const sample = await ctx.db.query("chainSamples").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    // The deployment row is large: it is looked at only while nothing was sampled from it.
    return { sample, listed: sample !== null || (await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique()) !== null };
  },
});

const NOTHING = packAnswers([]);

export const remembered = internalQuery({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const body = async (live: boolean) =>
      (await ctx.db.query("sampleAnswers").withIndex("by_part", (q) => q.eq("chainId", chainId).eq("live", live)).collect()).map((p) => p.body).join("") || NOTHING;
    return {
      deployment: await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique(),
      live: await body(true),
      settings: await body(false),
    };
  },
});

export const saveSample = internalMutation({
  args: {
    sample: v.object({
      chainId: v.number(),
      blockNumber: v.string(),
      watched: v.array(v.string()),
      seen: v.array(v.string()),
      nativeUsd8: v.string(),
      fullAt: v.number(),
      slowAt: v.number(),
      liveAt: v.optional(v.number()),
      updatedAt: v.number(),
    }),
    /** The packed answers that changed. */
    bodies: v.array(v.object({ live: v.boolean(), body: v.string() })),
  },
  handler: async (ctx, { sample, bodies }) => {
    const { chainId } = sample;
    const existing = await ctx.db.query("chainSamples").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (existing) await ctx.db.replace(existing._id, sample);
    else await ctx.db.insert("chainSamples", sample);
    for (const { live, body } of bodies) {
      for (const old of await ctx.db.query("sampleAnswers").withIndex("by_part", (q) => q.eq("chainId", chainId).eq("live", live)).collect()) await ctx.db.delete(old._id);
      for (let part = 0; part * PART_CHARS < body.length; part++) await ctx.db.insert("sampleAnswers", { chainId, live, part, body: body.slice(part * PART_CHARS, (part + 1) * PART_CHARS) });
    }
  },
});

/** A chain whose addresses changed: nothing remembered of it holds, and the next run reads everything. */
export async function forgetSample(ctx: MutationCtx, chainId: number): Promise<void> {
  for (const row of await ctx.db.query("chainSamples").withIndex("by_chain", (q) => q.eq("chainId", chainId)).collect()) await ctx.db.delete(row._id);
  for (const row of await ctx.db.query("sampleAnswers").withIndex("by_part", (q) => q.eq("chainId", chainId)).collect()) await ctx.db.delete(row._id);
}

/** The gas price, and the time every value of the chain was last found true: written by every completed sample. */
export const storeGas = internalMutation({
  args: { chainId: v.number(), baseFeeWei: v.string(), priorityFeeWei: v.string(), nativeUsd8: v.string(), blockNumber: v.string(), blockTime: v.optional(v.number()) },
  handler: async (ctx, a) => {
    const row = { ...a, updatedAt: Date.now() };
    const existing = await ctx.db.query("chainGas").withIndex("by_chain", (q) => q.eq("chainId", a.chainId)).unique();
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("chainGas", row);
  },
});
