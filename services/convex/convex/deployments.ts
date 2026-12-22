// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Writes a chain's deployment row from its verified release manifest: `setFromManifest` takes the manifest itself
// (schema 2: Hubs, Spokes, each integration's core stack, the markets, two per pool, and the debt
// reserves); `setDeployment` takes the same fields one by one. Run by an operator with each release (internal: no
// client can call either).

import { v } from "convex/values";
import { internalMutation, type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { explorerLinks } from "./lib/explorer.ts";
import { SWAP_VENUE_CONTRACTS, externalAddress, swapContracts, swapPoolsOfManifest, type SwapPool } from "./lib/swapContracts.ts";
import { chainSlug } from "./lib/format.ts";
import { forgetSample } from "./ingest/sampler.ts";
import { allDeployments } from "./model.ts";

const lower = (x: string) => x.toLowerCase();
const addr = v.string();
const integration = v.object({ integrationId: v.number(), kind: v.string(), lpVault: addr, riskModule: addr, liquidationModule: addr, aaveAdapter: addr, flashloanRepay: addr });
const market = v.object({
  marketId: v.string(),
  integrationId: v.number(),
  kind: v.union(v.literal("full-range"), v.literal("custom-range")),
  name: v.string(),
  pool: v.string(),
  spoke: addr,
  hub: addr,
  vaultToken: addr,
  lpOracle: addr,
  reserveId: v.string(),
  tokens: v.array(addr),
});

const swapPool = v.union(
  v.object({ venue: v.literal("uniswap-v4"), currency0: addr, currency1: addr, fee: v.number(), tickSpacing: v.number(), hooks: addr }),
  v.object({ venue: v.literal("uniswap-v3"), token0: addr, token1: addr, fee: v.number() }),
);

const deploymentArgs = {
  chainId: v.number(),
  hubs: v.array(v.object({ address: addr, label: v.string(), tier: v.number() })),
  lendSpokes: v.array(addr),
  /** A Spoke with its home Hub; a bare address (an older caller) has no home Hub recorded. */
  cdpSpokes: v.array(v.union(addr, v.object({ address: addr, hub: v.optional(addr) }))),
  accessManager: v.optional(addr),
  integrations: v.optional(v.array(integration)),
  markets: v.optional(v.array(market)),
  debtReserves: v.optional(v.array(v.object({ spoke: addr, reserveId: v.string(), fixedPrice: v.boolean() }))),
  feeRecipient: v.optional(addr),
  explorerUrl: v.string(),
  nativeUsdFeed: addr,
  release: v.string(),
  spokeOracles: v.optional(v.array(v.object({ spoke: addr, oracle: addr }))),
  // The manifest's `external` list as is ({ group, name, address, standIn }); the swap provider reads it.
  external: v.optional(v.array(v.object({ group: v.string(), name: v.string(), address: addr, standIn: v.boolean() }))),
  // The manifest's `pools` the swap provider routes through (v3 and v4), for the Uniswap swap on Ethereum Sepolia.
  swapPools: v.optional(v.array(swapPool)),
  // The manifest's routers (contracts/design/routers.md); absent before step 13 has run.
  routers: v.optional(v.object({ borrowRouter: addr, actionRouter: addr, permit2: addr })),
  // The manifest's price feeds and their heartbeats, for the app's stale-price check.
  feeds: v.optional(v.array(v.object({ feed: addr, heartbeatSeconds: v.number() }))),
  // The manifest's `roles.aaveGovernanceExecutor`: the Aave governance executor, checked as the holder of the price-source role (oracle.ts).
  aaveGovernanceExecutor: v.optional(addr),
  // The replaced core's addresses, which older callers (the web app's local seed) still pass; accepted and not stored.
  marketRegistry: v.optional(addr),
  timelock: v.optional(addr),
};

/**
 * Every price feed the manifest lists with its heartbeat (markets[].feeds, debtReserves[].feeds), once per feed: a feed
 * listed twice keeps the shorter heartbeat, so a price is never called fresh longer than its feed promises.
 */
export function feedsOfManifest(m: Json): { feed: string; heartbeatSeconds: number }[] {
  const out = new Map<string, number>();
  for (const owner of [...(m.markets ?? []), ...(m.debtReserves ?? [])] as Json[]) {
    for (const f of (owner.feeds ?? []) as Json[]) {
      const feed = lower(String(f.feed));
      const heartbeat = Number(f.heartbeatSeconds);
      if (!Number.isFinite(heartbeat) || heartbeat <= 0) continue;
      out.set(feed, Math.min(heartbeat, out.get(feed) ?? heartbeat));
    }
  }
  return [...out].map(([feed, heartbeatSeconds]) => ({ feed, heartbeatSeconds }));
}

type DeploymentArgs = {
  chainId: number;
  hubs: { address: string; label: string; tier: number }[];
  lendSpokes: string[];
  cdpSpokes: (string | { address: string; hub?: string })[];
  accessManager?: string;
  integrations?: { integrationId: number; kind: string; lpVault: string; riskModule: string; liquidationModule: string; aaveAdapter: string; flashloanRepay: string }[];
  markets?: { marketId: string; integrationId: number; kind: "full-range" | "custom-range"; name: string; pool: string; spoke: string; hub: string; vaultToken: string; lpOracle: string; reserveId: string; tokens: string[] }[];
  debtReserves?: { spoke: string; reserveId: string; fixedPrice: boolean }[];
  feeRecipient?: string;
  explorerUrl: string;
  nativeUsdFeed: string;
  release: string;
  spokeOracles?: { spoke: string; oracle: string }[];
  external?: { group: string; name: string; address: string; standIn: boolean }[];
  swapPools?: SwapPool[];
  routers?: { borrowRouter: string; actionRouter: string; permit2: string };
  feeds?: { feed: string; heartbeatSeconds: number }[];
  aaveGovernanceExecutor?: string;
};

async function write(ctx: MutationCtx, a: DeploymentArgs) {
  if (a.hubs.length === 0 || a.lendSpokes.length === 0) throw new Error(`deployment of chain ${a.chainId} needs at least one Hub and one Lend Spoke`);
  const home = new Map((a.markets ?? []).map((m) => [lower(m.spoke), lower(m.hub)]));
  const row = {
    chainId: a.chainId,
    chainSlug: chainSlug(a.chainId),
    hubs: a.hubs.map((h) => ({ ...h, address: lower(h.address) })),
    lendSpokes: a.lendSpokes.map(lower),
    cdpSpokes: a.cdpSpokes.map((s) => {
      const address = lower(typeof s === "string" ? s : s.address);
      const hub = typeof s === "string" ? home.get(address) : s.hub ? lower(s.hub) : home.get(address);
      return { address, ...(hub ? { hub } : {}) };
    }),
    ...(a.accessManager ? { accessManager: lower(a.accessManager) } : {}),
    ...(a.integrations
      ? { integrations: a.integrations.map((x) => ({ integrationId: x.integrationId, kind: x.kind, lpVault: lower(x.lpVault), riskModule: lower(x.riskModule), liquidationModule: lower(x.liquidationModule), aaveAdapter: lower(x.aaveAdapter), flashloanRepay: lower(x.flashloanRepay) })) }
      : {}),
    ...(a.markets
      ? { markets: a.markets.map((m) => ({ ...m, pool: lower(m.pool), spoke: lower(m.spoke), hub: lower(m.hub), vaultToken: lower(m.vaultToken), lpOracle: lower(m.lpOracle), tokens: m.tokens.map(lower) })) }
      : {}),
    ...(a.debtReserves ? { debtReserves: a.debtReserves.map((r) => ({ ...r, spoke: lower(r.spoke) })) } : {}),
    ...(a.feeRecipient ? { feeRecipient: lower(a.feeRecipient) } : {}),
    explorerUrl: a.explorerUrl,
    nativeUsdFeed: lower(a.nativeUsdFeed),
    release: a.release,
    ...(a.spokeOracles ? { spokeOracles: a.spokeOracles.map((x) => ({ spoke: lower(x.spoke), oracle: lower(x.oracle) })) } : {}),
    ...(a.external ? { external: a.external.map((x) => ({ group: x.group, name: x.name, address: lower(x.address), standIn: x.standIn })) } : {}),
    ...(a.swapPools?.length ? { swapPools: a.swapPools } : {}),
    ...(a.routers ? { routers: { borrowRouter: lower(a.routers.borrowRouter), actionRouter: lower(a.routers.actionRouter), permit2: lower(a.routers.permit2) } } : {}),
    ...(a.feeds?.length ? { feeds: a.feeds.map((f) => ({ feed: lower(f.feed), heartbeatSeconds: f.heartbeatSeconds })) } : {}),
    ...(a.aaveGovernanceExecutor ? { aaveGovernanceExecutor: lower(a.aaveGovernanceExecutor) } : {}),
  };
  const existing = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", a.chainId)).unique();
  if (existing) await ctx.db.replace(existing._id, row);
  else await ctx.db.insert("deployments", row);
  // What the sampler remembers of the chain was read through the old addresses: its next run reads everything.
  await forgetSample(ctx, a.chainId);
}

export const setDeployment = internalMutation({
  args: deploymentArgs,
  handler: async (ctx, { marketRegistry: _m, timelock: _t, ...a }) => write(ctx, a),
});

type Json = Record<string, any>;

/** The deployment row of one release manifest (schema 2), as the services read it (`chainDeploymentOf`). */
export function deploymentOfManifest(m: Json, settings: { explorerUrl: string; nativeUsdFeed: string; spokeOracles?: { spoke: string; oracle: string }[] }): DeploymentArgs {
  if (m.schemaVersion !== 2) throw new Error(`release manifest schema ${m.schemaVersion}: this deployment reads schema 2`);
  return {
    chainId: m.chainId,
    hubs: m.aave.hubs.map((h: Json) => ({ address: h.address, label: h.label, tier: h.tier })),
    lendSpokes: m.aave.lendSpokes.map((s: Json) => s.address),
    cdpSpokes: m.aave.borrowSpokes.map((s: Json) => s.address),
    accessManager: m.avana.accessManager.address,
    integrations: m.avana.integrations.map((x: Json) => ({
      integrationId: x.integrationId,
      kind: x.kind,
      lpVault: x.lpVault.address,
      riskModule: x.riskModule.address,
      liquidationModule: x.liquidationModule.address,
      aaveAdapter: x.aaveAdapter.address,
      flashloanRepay: x.flashloanRepay.address,
    })),
    markets: m.markets.map((k: Json) => ({
      marketId: String(k.marketId),
      integrationId: k.integrationId,
      kind: k.kind,
      name: k.name,
      pool: k.pool,
      spoke: k.spoke,
      hub: k.hub,
      vaultToken: k.vaultToken.address,
      lpOracle: k.lpOracle.address,
      reserveId: String(k.reserveId),
      tokens: [...k.tokens],
    })),
    debtReserves: m.debtReserves.map((r: Json) => ({ spoke: r.spoke, reserveId: String(r.debtReserveId), fixedPrice: r.isGho === true })),
    feeRecipient: m.feeRecipient,
    explorerUrl: settings.explorerUrl,
    nativeUsdFeed: settings.nativeUsdFeed,
    release: m.release,
    ...(settings.spokeOracles ? { spokeOracles: settings.spokeOracles } : {}),
    ...(feedsOfManifest(m).length ? { feeds: feedsOfManifest(m) } : {}),
    external: m.external.map((e: Json) => ({ group: e.group, name: e.name, address: e.address, standIn: e.standIn })),
    ...(swapPoolsOfManifest(m.pools ?? []).length ? { swapPools: swapPoolsOfManifest(m.pools ?? []) } : {}),
    ...(m.routers ? { routers: { borrowRouter: m.routers.borrowRouter.address, actionRouter: m.routers.actionRouter.address, permit2: m.routers.permit2 } } : {}),
    ...(m.roles?.aaveGovernanceExecutor ? { aaveGovernanceExecutor: m.roles.aaveGovernanceExecutor } : {}),
  };
}

/**
 * Sets a chain's swap pools without rewriting the rest of its row (the row is too large for `npx convex run`):
 * `append` false replaces the list, true adds to it, so a long list goes in several calls.
 */
export const setSwapPools = internalMutation({
  args: {
    chainId: v.number(),
    // The manifest's `pools` entries, cut to the fields the swap reads.
    pools: v.array(v.object({ venue: v.string(), currency0: addr, currency1: addr, fee: v.number(), tickSpacing: v.optional(v.number()), hooks: v.optional(addr) })),
    append: v.boolean(),
  },
  handler: async (ctx, { chainId, pools, append }) => {
    const d = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (!d) throw new Error(`no deployment of chain ${chainId}`);
    const swapPools = [...(append ? (d.swapPools ?? []) : []), ...swapPoolsOfManifest(pools)];
    await ctx.db.patch(d._id, { swapPools });
    return swapPools.length;
  },
});

export const setFromManifest = internalMutation({
  args: { manifest: v.any(), explorerUrl: v.string(), nativeUsdFeed: v.string(), spokeOracles: v.optional(v.array(v.object({ spoke: addr, oracle: addr }))) },
  handler: async (ctx, { manifest, ...settings }) => write(ctx, deploymentOfManifest(manifest as Json, settings)),
});

/**
 * The block explorer of every served chain, for links the app builds itself (a receipt, the dashboard's activity):
 * `{ chainId, chainSlug, explorerUrl }`, with `explorerUrl` null for a chain that has no explorer (anvil).
 */
export const readExplorers = async (ctx: QueryCtx) =>
  (await allDeployments(ctx)).map((d) => ({ chainId: d.chainId, chainSlug: d.chainSlug, explorerUrl: explorerLinks(d.explorerUrl)?.base ?? null }));

export const explorers = query({ args: {}, handler: (ctx) => readExplorers(ctx) });

/**
 * How far each served chain's clock runs ahead of the wall clock, ms (`{ chainId, aheadMs }`), for ages the app shows
 * ("5 min ago", an oracle's "Last price"): a local chain whose time was advanced stamps its blocks in the future, and
 * an age against the wall clock would read as zero. Measured on the chain's most recent observation, its block time
 * minus the time Convex stored it, so it never exceeds the real lead: the newest stored log, or the sampler's last read
 * of the head block (`chainGas.blockTime`, written by every sample). The sampler's
 * read keeps the lead current when the chain's time is advanced with no new logs, which otherwise left every age small
 * and a stale price unflagged (anvil-qa F-053). 0 on a live network, whose blocks are stored after they are made, and
 * for a chain with neither. The app adds it to the wall clock.
 */
const CLOCK_SCAN = 500;
export const clocks = query({ args: {}, handler: (ctx) => readClocks(ctx) });

export async function readClocks(ctx: QueryCtx) {
    const chains = (await allDeployments(ctx)).map((d) => d.chainId);
    const newest = new Map<number, { at: number; storedAt: number }>();
    for (const l of await ctx.db.query("ingestedLogs").withIndex("by_at").order("desc").take(chains.length > 1 ? CLOCK_SCAN : 1)) {
      if (!newest.has(l.chainId)) newest.set(l.chainId, { at: l.at, storedAt: l._creationTime });
      if (newest.size === chains.length) break;
    }
    return Promise.all(chains.map(async (chainId) => {
      const head = await ctx.db.query("chainGas").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
      const sampled = head?.blockTime === undefined ? null : { at: head.blockTime * 1000, storedAt: head.updatedAt };
      const log = newest.get(chainId);
      const observed = sampled && (!log || sampled.storedAt > log.storedAt) ? sampled : log;
      return { chainId, aheadMs: observed ? Math.max(0, Math.round(observed.at - observed.storedAt)) : 0 };
    }));
}
/**
 * The swap provider's contracts on a chain (lib/swapContracts.ts): each venue's router and quoter, the tokens by
 * symbol, Permit2, the v3 quoter and the pools the swap routes through; null for a chain with no deployment.
 */
export const swapContractsOf = query({
  args: { chainId: v.number() },
  handler: async (ctx, { chainId }) => {
    const d = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    // The swap's front-end fee goes to the manifest's feeRecipient.
    return d ? { ...swapContracts(d.chainId, d.nativeUsdFeed, d.external ?? [], { pools: d.swapPools ?? [], routersPermit2: d.routers?.permit2 }), feeRecipient: d.feeRecipient ?? null } : null;
  },
});

/**
 * The Avana routers of every served chain (`{ chainId, borrowRouter, actionRouter, permit2, v4Quoter }`): the app sends
 * each action as one call to one of them, its front-end fee inside the call. `v4Quoter` is the chain's Uniswap V4Quoter
 * (null without one), which prices the multi-hop legs of a Loop that borrows GHO. A chain whose manifest has no routers
 * is left out.
 */
const routeQuoter = (external: readonly { group: string; name: string; address: string }[]) =>
  externalAddress(external, SWAP_VENUE_CONTRACTS["uniswap-v4"].group, SWAP_VENUE_CONTRACTS["uniswap-v4"].quoters) ?? null;

export const routers = query({
  args: {},
  handler: async (ctx) =>
    (await ctx.db.query("deployments").collect()).flatMap((d) =>
      d.routers ? [{ chainId: d.chainId, ...d.routers, v4Quoter: routeQuoter(d.external ?? []) }] : [],
    ),
});
