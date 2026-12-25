// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { v } from "convex/values";
import { query } from "./_generated/server";

export const rewardsState = query({ args: { wallet: v.string() }, handler: async (): Promise<null> => null });

export const referrals = query({
  args: { wallet: v.string() },
  handler: async (): Promise<{ code: string | null; referred: number; earnedUsd: number }> => ({ code: null, referred: 0, earnedUsd: 0 }),
});

export interface SwapQuote {
  readonly id: string;
  readonly provider: string;
  readonly chainId: number;
  readonly inputAssetId: string;
  readonly outputAssetId: string;
  readonly inputAmount: number;
  readonly slippageBps: number;
  readonly status: "valid" | "unsupported" | "error";
  readonly rejectionReason?: string;
}

export const swapQuote = query({
  args: { chainId: v.number(), inputAssetId: v.string(), outputAssetId: v.string(), inputAmount: v.number(), slippageBps: v.optional(v.number()) },
  handler: async (_ctx, a): Promise<SwapQuote> => ({
    id: `${a.chainId}:${a.inputAssetId}:${a.outputAssetId}`,
    provider: "aggregator",
    chainId: a.chainId,
    inputAssetId: a.inputAssetId,
    outputAssetId: a.outputAssetId,
    inputAmount: a.inputAmount,
    slippageBps: a.slippageBps ?? 50,
    status: "unsupported",
    rejectionReason: "Swap quotes are not available yet.",
  }),
});

/** The in-app assistant's quota for a viewer: off. */
export const assistantQuota = query({ args: {}, handler: async (): Promise<{ enabled: false; remaining: 0 }> => ({ enabled: false, remaining: 0 }) });
