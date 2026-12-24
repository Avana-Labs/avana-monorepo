// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The faucet's grant records and its lock. The web app's server (app/lib/faucet) grants a signed-in wallet its test
// funds on a chain once: it claims the (chain, wallet) row, runs the grant, then finishes the row as done (with the
// steps it recorded) or failed (the next claim retries it). Mutations are serializable, so two requests for one wallet
// cannot both claim it, and a chain runs one grant at a time: every grant signs from the same faucet wallet, whose
// nonces two grants side by side would race for. A pending claim whose run ended without finishing (the server
// function was stopped) holds the lock until `lockedUntil`, then the next claim takes over.
//
// The functions are public because their only caller is the web app's server through an external Convex client; each
// requires `CONVEX_FAUCET_SECRET`, compared in constant time, and fails closed when it is unset or short.

import { v } from "convex/values";
import { codedError } from "./codedError";
import { internalMutation, mutation, query } from "./_generated/server";
import { recordGrantActivity } from "./lib/grantActivity.ts";
import { hmacHex } from "./lib/keeperHealth";

/** How long a claim holds the lock: longer than the server function may run (its maxDuration is 300 s). */
export const LOCK_MS = 6 * 60 * 1000;
/** New wallets one network gets test funds for in a day (Josue, 24 Dec 2026): a script cannot empty the faucet. */
export const MAX_NEW_WALLETS_PER_NETWORK_PER_DAY = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const WALLET = /^0x[0-9a-f]{40}$/;
const CHAIN = /^[a-z]{1,16}$/;
const CLAIM_ID = /^[0-9a-f-]{16,64}$/;

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function checkSecret(secret: string): void {
  const required = process.env.CONVEX_FAUCET_SECRET;
  if (!required || required.length < 32 || !safeEqual(secret, required)) throw codedError("UNAUTHORIZED: faucet secret required");
}

function checkWallet(wallet: string): string {
  const w = wallet.toLowerCase();
  if (!WALLET.test(w)) throw codedError("INVALID_GRANT: wallet is a 20-byte address");
  return w;
}

function checkChainId(chainId: number): void {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw codedError("INVALID_GRANT: chainId is a positive integer");
}

const step = v.object({ step: v.string(), detail: v.string(), txHash: v.optional(v.string()), failed: v.optional(v.boolean()) });

type Row = {
  chainId: number;
  chain: string;
  wallet: string;
  grantedAt?: number;
  steps?: { step: string; detail: string; txHash?: string; failed?: boolean }[];
};

/** A done row as the faucet answers it: the chain's name, the wallet, when it was granted and its steps. */
const recordOf = (row: Row) => ({ chainId: row.chainId, chain: row.chain, wallet: row.wallet, grantedAt: row.grantedAt ?? 0, steps: row.steps ?? [] });

/**
 * Claims the wallet's grant on the chain. "done": the wallet has its grant (the record); "busy": a grant for this wallet
 * or another on the same chain is running, ask again shortly; "claimed": the caller holds the lock under `claimId` and
 * runs the grant, then calls `finish`; "full": the wallet is new and its `network` (the caller's IP, kept only as a
 * salted hash) had its new wallets of the day. A wallet the faucet knows is never "full": a failed grant is retried.
 */
export const claim = mutation({
  args: { secret: v.string(), chainId: v.number(), chain: v.string(), wallet: v.string(), claimId: v.string(), network: v.optional(v.string()) },
  handler: async (ctx, { secret, chainId, chain, wallet, claimId, network }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const w = checkWallet(wallet);
    if (!CHAIN.test(chain)) throw codedError("INVALID_GRANT: chain is a chain name");
    if (!CLAIM_ID.test(claimId)) throw codedError("INVALID_GRANT: claimId is a UUID");
    const now = Date.now();
    const row = await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", w).eq("chainId", chainId)).unique();
    if (row?.status === "done") return { state: "done" as const, record: recordOf(row) };
    // A granted row re-claimed (`reclaim`) keeps its grantedAt: while that re-run holds the lock the chain is busy, and
    // once its lock went stale the row is the done grant it was, never granted again from scratch.
    if (row?.status === "pending" && row.grantedAt !== undefined) {
      if (row.lockedUntil > now) return { state: "busy" as const };
      await ctx.db.patch(row._id, { status: "done", lockedUntil: now });
      return { state: "done" as const, record: recordOf(row) };
    }
    const running = await ctx.db.query("faucetGrants").withIndex("by_chain_status", (q) => q.eq("chainId", chainId).eq("status", "pending")).collect();
    if (running.some((r) => r.lockedUntil > now)) return { state: "busy" as const };
    const networkHash = network ? (await hmacHex(secret, `faucet-network:${network.slice(0, 100)}`)).slice(0, 32) : undefined;
    if (!row && networkHash) {
      const known = await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", w)).first();
      if (!known) {
        const today = await ctx.db
          .query("faucetGrants")
          .withIndex("by_network", (q) => q.eq("networkHash", networkHash).gte("_creationTime", now - DAY_MS))
          .collect();
        if (new Set(today.map((r) => r.wallet)).size >= MAX_NEW_WALLETS_PER_NETWORK_PER_DAY) return { state: "full" as const };
      }
    }
    const claimed = { status: "pending" as const, chain, claimId, claimedAt: now, lockedUntil: now + LOCK_MS };
    if (row) await ctx.db.patch(row._id, { ...claimed, error: undefined, failedStep: undefined, steps: undefined, grantedAt: undefined });
    else await ctx.db.insert("faucetGrants", { chainId, wallet: w, ...claimed, ...(networkHash ? { networkHash } : {}) });
    return { state: "claimed" as const };
  },
});

/**
 * Finishes the claimed grant: "done" records the steps, "failed" the error (and the step that failed). Only the claim
 * that holds the row finishes it; a claim that lost the row (it went stale and another took over) changes nothing.
 */
export const finish = mutation({
  args: {
    secret: v.string(),
    chainId: v.number(),
    wallet: v.string(),
    claimId: v.string(),
    outcome: v.union(
      v.object({ status: v.literal("done"), steps: v.array(step) }),
      v.object({ status: v.literal("failed"), error: v.string(), failedStep: v.optional(v.string()), steps: v.array(step) }),
    ),
  },
  handler: async (ctx, { secret, chainId, wallet, claimId, outcome }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const w = checkWallet(wallet);
    const row = await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", w).eq("chainId", chainId)).unique();
    if (!row || row.status !== "pending" || row.claimId !== claimId) return { finished: false };
    const now = Date.now();
    if (outcome.status === "done") {
      await ctx.db.patch(row._id, { status: "done", grantedAt: now, steps: outcome.steps, lockedUntil: now });
      await recordGrantActivity(ctx, chainId, w, outcome.steps, now);
      return { finished: true, record: recordOf({ ...row, grantedAt: now, steps: outcome.steps }) };
    }
    await ctx.db.patch(row._id, {
      status: "failed",
      steps: outcome.steps,
      error: outcome.error.slice(0, 500),
      ...(outcome.failedStep !== undefined ? { failedStep: outcome.failedStep.slice(0, 100) } : {}),
      lockedUntil: now,
    });
    return { finished: true };
  },
});

/** A line of a grant that sends something: a failed one is worth a re-run (the web app's onboarding/grant-lines.ts). */
const isGrantLine = (name: string) => name === "gas" || name.startsWith("token ") || name.startsWith("stake ") || name.endsWith(" LP");

/**
 * Claims a granted (done) row again under the chain's lock, keeping its record: "lines" when lines of it failed (the web
 * app re-runs only those), "lp" to add one market's LP ("Get LP": the grant gives about half of them), "gas" for a "Get
 * gas" refill, no sooner than `everyMs` after the last one. "none": no granted row (or, for "lines", nothing failed);
 * "wait": the next refill is allowed at `until`.
 */
export const reclaim = mutation({
  args: {
    secret: v.string(),
    chainId: v.number(),
    wallet: v.string(),
    claimId: v.string(),
    kind: v.union(v.literal("lines"), v.literal("lp"), v.literal("gas")),
    everyMs: v.number(),
  },
  handler: async (ctx, { secret, chainId, wallet, claimId, kind, everyMs }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const w = checkWallet(wallet);
    if (!CLAIM_ID.test(claimId)) throw codedError("INVALID_GRANT: claimId is a UUID");
    const now = Date.now();
    const row = await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", w).eq("chainId", chainId)).unique();
    if (!row || row.grantedAt === undefined || (row.status !== "done" && row.status !== "pending")) return { state: "none" as const };
    if (kind === "lines" && !(row.steps ?? []).some((s) => s.failed && isGrantLine(s.step))) {
      return { state: "none" as const };
    }
    if (kind === "gas" && row.gasRefilledAt !== undefined && now - row.gasRefilledAt < Math.max(0, everyMs)) {
      return { state: "wait" as const, until: row.gasRefilledAt + everyMs };
    }
    const running = await ctx.db.query("faucetGrants").withIndex("by_chain_status", (q) => q.eq("chainId", chainId).eq("status", "pending")).collect();
    if (running.some((r) => r.lockedUntil > now)) return { state: "busy" as const };
    await ctx.db.patch(row._id, { status: "pending", claimId, claimedAt: now, lockedUntil: now + LOCK_MS });
    return { state: "claimed" as const, record: recordOf(row) };
  },
});

/** Releases a re-claimed row as done with its merged `steps`; `gasRefilled` records the refill's time. */
export const refinish = mutation({
  args: { secret: v.string(), chainId: v.number(), wallet: v.string(), claimId: v.string(), steps: v.array(step), gasRefilled: v.boolean() },
  handler: async (ctx, { secret, chainId, wallet, claimId, steps, gasRefilled }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const w = checkWallet(wallet);
    const row = await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", w).eq("chainId", chainId)).unique();
    if (!row || row.status !== "pending" || row.claimId !== claimId || row.grantedAt === undefined) return { finished: false };
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "done", steps, lockedUntil: now, ...(gasRefilled ? { gasRefilledAt: now } : {}) });
    await recordGrantActivity(ctx, chainId, w, steps, now);
    return { finished: true };
  },
});

/** The wallet's recorded (done) grants: on one chain when `chainId` is given, else on every chain. */
export const recorded = query({
  args: { secret: v.string(), wallet: v.string(), chainId: v.optional(v.number()) },
  handler: async (ctx, { secret, wallet, chainId }) => {
    checkSecret(secret);
    const w = checkWallet(wallet);
    if (chainId !== undefined) checkChainId(chainId);
    const rows = await ctx.db
      .query("faucetGrants")
      .withIndex("by_wallet", (q) => (chainId === undefined ? q.eq("wallet", w) : q.eq("wallet", w).eq("chainId", chainId)))
      .collect();
    // A granted row being re-run (pending, grantedAt kept) is still the wallet's grant.
    return rows.filter((r) => r.status === "done" || (r.status === "pending" && r.grantedAt !== undefined)).map(recordOf);
  },
});

/**
 * What a grant's LP lines read from the chain's release manifest, as the deployment row keeps it: the integrations'
 * LPVaults, the markets with their bands (from `markets`; a market not indexed yet is left out), their Spoke (their
 * Borrow section) and whether they take pledges now, and the `external` list. Null for a chain with no deployment.
 */
export const chainManifest = query({
  args: { secret: v.string(), chainId: v.number() },
  handler: async (ctx, { secret, chainId }) => {
    checkSecret(secret);
    checkChainId(chainId);
    const d = await ctx.db.query("deployments").withIndex("by_chain", (q) => q.eq("chainId", chainId)).unique();
    if (!d) return null;
    const markets = [];
    for (const m of d.markets ?? []) {
      const indexed = await ctx.db
        .query("markets")
        .withIndex("by_key", (q) => q.eq("chainId", chainId).eq("integrationId", m.integrationId).eq("marketId", m.marketId))
        .unique();
      if (!indexed) continue;
      markets.push({
        marketId: m.marketId,
        name: m.name,
        integrationId: m.integrationId,
        kind: m.kind,
        pool: m.pool,
        tokens: m.tokens,
        bandLower: indexed.bandLower,
        bandUpper: indexed.bandUpper,
        spoke: indexed.spoke,
        open: indexed.active && !indexed.paused && !indexed.frozen,
      });
    }
    return {
      chainId,
      integrations: (d.integrations ?? []).map((x) => ({ integrationId: x.integrationId, kind: x.kind, lpVault: x.lpVault, riskModule: x.riskModule })),
      markets,
      external: (d.external ?? []).map((e) => ({ group: e.group, name: e.name, address: e.address, standIn: e.standIn })),
    };
  },
});

/** Writes or corrects the Activity rows of finished grants (a second run changes none); run by hand after a deploy. */
export const backfillGrantActivity = internalMutation({
  args: {},
  handler: async (ctx) => {
    let written = 0;
    for (const row of await ctx.db.query("faucetGrants").collect()) {
      if (row.status !== "done" || row.grantedAt === undefined) continue;
      written += await recordGrantActivity(ctx, row.chainId, row.wallet, row.steps ?? [], row.grantedAt);
    }
    return { written };
  },
});
