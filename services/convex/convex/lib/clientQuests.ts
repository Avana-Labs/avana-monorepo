// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Quests the app records itself because no chain event shows them: signing in, reading the risk primer, pinning a market and copying the invite link.

import type { MutationCtx } from "../_generated/server";
import { awardPoints } from "./rewards.ts";

export const CLIENT_QUEST_POINTS: Readonly<Record<string, number>> = {
  "connect-wallet": 25,
  "review-risk-basics": 15,
  "favorite-market": 20,
  "favorite-lend-market": 20,
  "share-referral-link": 15,
};

export const PIN_QUEST_OF_SCOPE: Readonly<Record<"lend" | "pool", string>> = { pool: "favorite-market", lend: "favorite-lend-market" };

export function isClientQuest(questId: string): boolean {
  return Object.hasOwn(CLIENT_QUEST_POINTS, questId) && !Object.values(PIN_QUEST_OF_SCOPE).includes(questId);
}

export async function awardClientQuest(ctx: Pick<MutationCtx, "db">, wallet: string, questId: string, at: number): Promise<boolean> {
  if (!Object.hasOwn(CLIENT_QUEST_POINTS, questId)) return false;
  return awardPoints(ctx, { wallet, kind: "quest", key: `quest:${questId}`, points: CLIENT_QUEST_POINTS[questId]!, at, questId });
}
