// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The signed-in tab's own data in ONE live query: membership, profile, onboarding gate, Borrow account pointers, the Ask AI quota and the notification feed.

import { v } from "convex/values";
import { api } from "../_generated/api";
import { query } from "../_generated/server";
import { getSessionWallet } from "../walletAuth";

/** Rows of the notification feed the bell shows (the digest hook asks for as many). */
export const TAB_FEED_LIMIT = 100;

export const state = query({
  args: { wallet: v.string(), network: v.optional(v.string()) },
  handler: async (ctx, { wallet, network }) => {
    // Until Convex has the wallet's session (the token is still being checked) the tab waits: it never reads a part as missing because the session was not there yet.
    if (!/^0x[0-9a-fA-F]{40}$/.test(wallet) || (await getSessionWallet(ctx)) !== wallet.toLowerCase()) return { authed: false as const };
    const part = async <T>(read: () => Promise<T>): Promise<T | null> => {
      try {
        return await read();
      } catch {
        return null;
      }
    };
    const [membership, profile, gate, pointers, quota, notifications] = await Promise.all([
      part(() => ctx.runQuery(api.wallet.membership.get, { wallet })),
      part(() => ctx.runQuery(api.wallet.profiles.getMine, {})),
      part(() => ctx.runQuery(api.onboarding.getOnboardingGateState, { wallet, ...(network ? { network } : {}) })),
      part(() => ctx.runQuery(api.wallet.positions.borrowAccountPointers, { wallet })),
      part(() => ctx.runQuery(api.askAI.quota, {})),
      part(() => ctx.runQuery(api.wallet.notifications.list, { wallet, limit: TAB_FEED_LIMIT })),
    ]);
    return { authed: true as const, membership, profile, gate, pointers, quota, notifications };
  },
});
