// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The funds themselves are real: the page asks the faucet (`/api/faucet/grant`) for the wallet's test funds, so this module never writes balances or positions (the chain and the indexer own those).

import { v } from "convex/values";
import { codedError } from "./codedError";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { mutation, query } from "./_generated/server";
import { getSessionWallet } from "./walletAuth";
import { consumeWriteBudget } from "./writeRateLimit";
import { normalizeWallet } from "./lib/wallet.ts";

/** The starting equity the reference grant gives each wallet (USD). */
export const STARTER_EQUITY_USD = 1_000_000;

const DEFAULT_ECONOMY = {
  perUserTargetUsd: 1_000_000,
  minMultiplier: 0.8,
  maxMultiplier: 1.2,
};

const DEFAULT_BASKET = [
  { tokenId: "usdc", weight: 0.4 },
  { tokenId: "eth", weight: 0.25 },
  { tokenId: "dai", weight: 0.1 },
  { tokenId: "wbtc", weight: 0.1 },
  { tokenId: "aave", weight: 0.1 },
  { tokenId: "uni", weight: 0.05 },
];

const SEED_VERSION = 1;

export const DEFAULT_CONFIG = {
  basket: DEFAULT_BASKET,
  seedVersion: SEED_VERSION,
  tweetTemplate:
    "I'm practicing lending and borrowing against AMM LP positions with test tokens on Avana.",
  xHandle: "AvanaFinance",
  resourcesLinks: [
    { label: "Read the docs", href: "/docs" },
    { label: "Explore markets", href: "/borrow" },
  ],
};

export type OnboardingStep = "wallet" | "analyzing" | "eligible" | "xPending" | "xConfirmed" | "claimPending" | "done" | "waitlisted";

export function deriveTier(wallet: string, min: number, max: number): { tier: number; seed: string } {
  let hash = 2166136261;
  for (let i = 0; i < wallet.length; i++) {
    hash ^= wallet.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unit = ((hash >>> 0) % 1000) / 1000;
  return { tier: Number((min + unit * (max - min)).toFixed(4)), seed: (hash >>> 0).toString(16) };
}

/** The signed-in wallet, which must be the one the call names. */
async function requireWallet(ctx: QueryCtx | MutationCtx, wallet: string): Promise<string> {
  const authed = await getSessionWallet(ctx);
  if (!authed || authed !== wallet.toLowerCase()) throw codedError("UNAUTHENTICATED: connect this wallet and sign in to continue.");
  return normalizeWallet(authed);
}

/** `requireWallet` for a step the wallet writes: held to the shared write budget. */
async function requireWritingWallet(ctx: MutationCtx, requested: string): Promise<string> {
  const wallet = await requireWallet(ctx, requested);
  await consumeWriteBudget(ctx, `wallet:${wallet}`);
  return wallet;
}

const onboardingNetwork = v.union(v.literal("sandbox"), v.literal("ethereum-sepolia"), v.literal("base-sepolia"), v.literal("anvil"));

function profileForWallet(ctx: QueryCtx | MutationCtx, wallet: string) {
  return ctx.db
    .query("onboardingProfiles")
    .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
    .unique();
}

/** How many wallets entered and what the legacy grant gave them: counters for the stats, never a limit. */
async function economyCounts(ctx: QueryCtx | MutationCtx) {
  const row = await ctx.db.query("onboardingEconomy").first();
  return { row, userCount: row?.userCount ?? 0, totalGrantedUsd: row?.totalGrantedUsd ?? 0 };
}

type Profile = NonNullable<Awaited<ReturnType<typeof profileForWallet>>>;

export const LEGACY_DONE_NETWORK = "sandbox";

function doneNetworksOf(profile: Profile): string[] {
  if (profile.onboardingStep !== "done") return [];
  return profile.doneNetworks ?? [LEGACY_DONE_NETWORK];
}

function stepOn(profile: Profile | null, network: string | undefined): OnboardingStep {
  const stored = (profile?.onboardingStep ?? "wallet") as OnboardingStep;
  if (!profile || !network || stored !== "done") return stored;
  return doneNetworksOf(profile).includes(network) ? "done" : "eligible";
}

function profileView(profile: Profile | null) {
  if (!profile) return null;
  return {
    wallet: profile.wallet,
    createdAt: profile.createdAt,
    seedVersion: profile.seedVersion,
    onboardingStep: profile.onboardingStep,
    onboardedAt: profile.onboardedAt,
    eligibilityTier: profile.eligibilityTier,
    tierSeed: profile.tierSeed,
    allocatedUsd: profile.allocatedUsd,
    basketSnapshot: profile.basketSnapshot,
    xHandle: profile.xHandle,
    tweetUrl: profile.tweetUrl,
    tweetedAt: profile.tweetedAt,
    claimTxSynthetic: profile.claimTxSynthetic,
  };
}

/** The signed-in gate in one read: the wallet's step and profile always, the wallet count only while onboarding (a finished wallet stops reading the shared counter, so other wallets' entries never invalidate it). */
export const getOnboardingGateState = query({
  args: { wallet: v.string(), network: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const wallet = await requireWallet(ctx, args.wallet);
    const profile = await profileForWallet(ctx, wallet);
    const view = { onboardingStep: stepOn(profile, args.network), profile: profileView(profile), config: DEFAULT_CONFIG };
    if (view.onboardingStep === "done") return { ...view, economy: null };
    const counts = await economyCounts(ctx);
    return {
      ...view,
      economy: { userCount: counts.userCount, perUserTargetUsd: DEFAULT_ECONOMY.perUserTargetUsd },
    };
  },
});

const FINAL = new Set<OnboardingStep>(["done"]);

const ENTERABLE = new Set<string>(["eligible", "xPending", "xConfirmed", "claimPending", "waitlisted"]);

async function advance(ctx: MutationCtx, wallet: string, step: OnboardingStep, patch: Partial<Profile> = {}): Promise<OnboardingStep> {
  const existing = await profileForWallet(ctx, wallet);
  if (existing) {
    if (FINAL.has(existing.onboardingStep as OnboardingStep)) return existing.onboardingStep as OnboardingStep;
    await ctx.db.patch(existing._id, { onboardingStep: step, ...patch });
    return step;
  }
  await ctx.db.insert("onboardingProfiles", { wallet, createdAt: Date.now(), seedVersion: SEED_VERSION, onboardingStep: step, ...patch });
  return step;
}

async function requireProfile(ctx: MutationCtx, wallet: string, what: string): Promise<Profile> {
  const profile = await profileForWallet(ctx, wallet);
  if (!profile) throw codedError(`NO_PROFILE: start onboarding before ${what}.`);
  return profile;
}

export const beginAnalysis = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args) => advance(ctx, await requireWritingWallet(ctx, args.wallet), "analyzing"),
});

export const startAnalysis = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireWritingWallet(ctx, args.wallet);
    const { tier, seed } = deriveTier(wallet, DEFAULT_ECONOMY.minMultiplier, DEFAULT_ECONOMY.maxMultiplier);
    return advance(ctx, wallet, "eligible", { eligibilityTier: tier, tierSeed: seed });
  },
});

export const startTweet = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireWritingWallet(ctx, args.wallet);
    const profile = await requireProfile(ctx, wallet, "sharing");
    if (profile.onboardingStep === "xConfirmed") return "xConfirmed" as const;
    return advance(ctx, wallet, "xPending");
  },
});

/** Confirms the share with the handle and tweet URL (an attestation; nothing is verified on X). */
export const confirmTweet = mutation({
  args: { wallet: v.string(), xHandle: v.optional(v.string()), tweetUrl: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const wallet = await requireWritingWallet(ctx, args.wallet);
    await requireProfile(ctx, wallet, "sharing");
    const xHandle = args.xHandle?.trim().replace(/^@/, "").slice(0, 32) || undefined;
    const tweetUrl = args.tweetUrl?.trim().slice(0, 280) || undefined;
    return advance(ctx, wallet, "xConfirmed", { ...(xHandle ? { xHandle } : {}), ...(tweetUrl ? { tweetUrl } : {}), tweetedAt: Date.now() });
  },
});

export const skipTweet = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireWritingWallet(ctx, args.wallet);
    await requireProfile(ctx, wallet, "continuing");
    return advance(ctx, wallet, "xConfirmed");
  },
});

export const beginClaim = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireWritingWallet(ctx, args.wallet);
    await requireProfile(ctx, wallet, "claiming");
    return advance(ctx, wallet, "claimPending");
  },
});

/** Completes onboarding: with the wallet's existing funds (the testnet's one-click entry, after the faucet's grant), or with the legacy starter grant. The faucet keeps its own per-wallet and per-network limits. */
export const claim = mutation({
  args: { wallet: v.string(), useExistingFunds: v.optional(v.boolean()), network: v.optional(onboardingNetwork) },
  handler: async (ctx, args) => {
    const wallet = await requireWritingWallet(ctx, args.wallet);
    const profile = await requireProfile(ctx, wallet, "entering");
    if (profile.onboardingStep === "done") {
      const networks = doneNetworksOf(profile);
      if (args.network && !networks.includes(args.network)) {
        await ctx.db.patch(profile._id, { doneNetworks: [...networks, args.network] });
      }
      return { status: "done" as const, allocatedUsd: profile.allocatedUsd ?? 0 };
    }
    if (args.useExistingFunds && !ENTERABLE.has(profile.onboardingStep ?? "")) {
      throw codedError("SETUP_INCOMPLETE: run the wallet check before entering.");
    }
    const allocatedUsd = args.useExistingFunds ? 0 : STARTER_EQUITY_USD;
    const counts = await economyCounts(ctx);
    await ctx.db.patch(profile._id, {
      onboardingStep: "done",
      onboardedAt: Date.now(),
      allocatedUsd,
      ...(args.network ? { doneNetworks: [args.network] } : {}),
    });
    const next = { userCount: counts.userCount + 1, totalGrantedUsd: counts.totalGrantedUsd + allocatedUsd };
    if (counts.row) await ctx.db.patch(counts.row._id, { ...next, status: "open" as const });
    else await ctx.db.insert("onboardingEconomy", { ...next, status: "open" });
    return { status: "done" as const, allocatedUsd };
  },
});
