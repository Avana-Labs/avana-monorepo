// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

import { v } from "convex/values";
import { query } from "./_generated/server";

export const rewardsState = query({ args: { wallet: v.string() }, handler: async (): Promise<null> => null });

export const referrals = query({
  args: { wallet: v.string() },
  handler: async (): Promise<{ code: string | null; referred: number; earnedUsd: number }> => ({ code: null, referred: 0, earnedUsd: 0 }),
});



