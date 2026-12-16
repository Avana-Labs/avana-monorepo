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
import { mutation, query } from "./_generated/server";

/** How long a claim holds the lock: longer than the server function may run (its maxDuration is 300 s). */
export const LOCK_MS = 6 * 60 * 1000;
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
 * runs the grant, then calls `finish`.
 */
export const claim = mutation({
  args: { secret: v.string(), chainId: v.number(), chain: v.string(), wallet: v.string(), claimId: v.string() },
  handler: async (ctx, { secret, chainId, chain, wallet, claimId }) => {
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
    const claimed = { status: "pending" as const, chain, claimId, claimedAt: now, lockedUntil: now + LOCK_MS };
    if (row) await ctx.db.patch(row._id, { ...claimed, error: undefined, failedStep: undefined, steps: undefined, grantedAt: undefined });
    else await ctx.db.insert("faucetGrants", { chainId, wallet: w, ...claimed });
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

/**
 * Claims a granted (done) row again under the chain's lock, keeping its record: "lines" when its token or LP lines
 * failed (the web app re-runs only those), "gas" for a "Get gas" refill, no sooner than `everyMs` after the last one.
 * "none": no granted row (or, for "lines", nothing failed); "wait": the next refill is allowed at `until`.
 */
export const reclaim = mutation({
  args: {
    secret: v.string(),
    chainId: v.number(),
    wallet: v.string(),
    claimId: v.string(),
    kind: v.union(v.literal("lines"), v.literal("gas")),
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
    if (kind === "lines" && !(row.steps ?? []).some((s) => s.failed && (s.step.startsWith("token ") || s.step.endsWith(" LP")))) {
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
 * LPVaults, the markets with their bands (from `markets`; a market not indexed yet is left out) and the `external`
 * list. Null for a chain with no deployment.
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
      });
    }
    return {
      chainId,
      integrations: (d.integrations ?? []).map((x) => ({ integrationId: x.integrationId, kind: x.kind, lpVault: x.lpVault })),
      markets,
      external: (d.external ?? []).map((e) => ({ group: e.group, name: e.name, address: e.address, standIn: e.standIn })),
    };
  },
});

/** One grant transfer as an Activity row: the test funds the faucet sent the wallet are the wallet's activity too. */
export type GrantActivityRow = {
  id: string;
  at: number;
  chainId: number;
  txHash: string;
  /** "USDC", or an LP's pair ("USDC/USDT"). */
  label: string;
  /** A token or gas line: what was sent ("1000 USDC"). */
  tokenAmountLabel?: string;
  /** An LP line: its USD value at the grant. */
  amountUsd?: number;
};

const WEI_PER_ETH = 10n ** 18n;

/** A sent grant step as an Activity row; null for a failed or chain-check step, or one whose detail does not parse. */
export function grantActivityRow(chainId: number, at: number, s: { step: string; detail: string; txHash?: string; failed?: boolean }): GrantActivityRow | null {
  if (s.failed || !s.txHash) return null;
  const base = { id: `grant:${chainId}:${s.txHash.toLowerCase()}:${s.step}`, at, chainId, txHash: s.txHash };
  if (s.step === "gas" || s.step === "gas refill") {
    // "topped up to 0.05 ETH (49000000000000000 wei)": the wei sent.
    const wei = /\((\d+) wei\)/.exec(s.detail)?.[1];
    if (!wei) return null;
    const whole = BigInt(wei);
    const eth = Number(whole / WEI_PER_ETH) + Number(whole % WEI_PER_ETH) / 1e18;
    return { ...base, label: "ETH", tokenAmountLabel: `${Number(eth.toPrecision(6))} ETH` };
  }
  if (s.step.startsWith("token ")) {
    // "1000 USDC (1000000000 units) sent".
    const m = /^([\d.,]+) (\S+)/.exec(s.detail);
    if (!m) return null;
    return { ...base, label: m[2]!, tokenAmountLabel: `${m[1]} ${m[2]}` };
  }
  if (s.step.endsWith(" LP")) {
    // "USDC/USDT (market 1:2), …: minted …; up to 1000 USDC + 1000 USDT ($1,000 each) on ticks […]".
    const pair = /up to [\d.,]+ (\S+) \+ [\d.,]+ (\S+) \(\$([\d,]+) each\)/.exec(s.detail);
    if (!pair) return null;
    return { ...base, label: `${pair[1]}/${pair[2]}`, amountUsd: 2 * Number(pair[3]!.replace(/,/g, "")) };
  }
  return null;
}

/**
 * The wallet's test-fund grants as Activity rows, newest first: each sent line (gas, tokens, LP positions) with its
 * transaction. Public like `wallet.activity.listForWallet`: the transfers are on chain, and error text is never returned.
 */
export const activity = query({
  args: { wallet: v.string() },
  handler: async (ctx, { wallet }) => {
    const w = checkWallet(wallet);
    const rows = await ctx.db.query("faucetGrants").withIndex("by_wallet", (q) => q.eq("wallet", w)).collect();
    const out: GrantActivityRow[] = [];
    for (const row of rows) {
      if (row.grantedAt === undefined) continue;
      for (const s of row.steps ?? []) {
        // A refill is dated when it ran; the grant's lines when it was granted.
        const at = s.step === "gas refill" ? (row.gasRefilledAt ?? row.grantedAt) : row.grantedAt;
        const mapped = grantActivityRow(row.chainId, at, s);
        if (mapped) out.push(mapped);
      }
    }
    return out.sort((a, b) => b.at - a.at);
  },
});
