// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { MutationCtx } from "../../_generated/server"
import { ASK_AI_CONFIG } from "./config"

/**
 * The app-wide Ask AI cost alarm. Every turn's reserved tokens are counted per UTC day, and a tagged console.error
 * (`[ask-ai-cost-alarm]`, once per day and level) is logged at 80% and 100% of `globalTokenAlarm.tokensPerDay`
 * (10,000 people × 50 messages × 25k = 12,500,000,000). It NEVER refuses a turn: nothing app-wide locks people out.
 *
 * The count is spread over shards so the turns of many people do not all write one row: at 250 messages a second a
 * shard is written about once a second. A shard crossing its
 * share of a level sums the day; the day's last shard to cross it is sure to see the total there, so each alarm is
 * raised no later than that and never before the total really reached it.
 */
const ALARM = ASK_AI_CONFIG.limits.globalTokenAlarm
export const GLOBAL_TOKEN_SHARDS = 256
const DAY_MS = 24 * 60 * 60 * 1_000

export function tokenDayOf(now: number) {
  return Math.floor(now / DAY_MS) * DAY_MS
}

export async function countGlobalAskAITokens(ctx: MutationCtx, tokens: number, now = Date.now()) {
  const day = tokenDayOf(now)
  const shard = Math.floor(Math.random() * GLOBAL_TOKEN_SHARDS)
  const row = await ctx.db
    .query("askAIGlobalTokenDays")
    .withIndex("by_day_shard", (q) => q.eq("day", day).eq("shard", shard))
    .unique()
  const before = row?.tokens ?? 0
  const after = before + tokens
  if (row) await ctx.db.patch(row._id, { tokens: after })
  else await ctx.db.insert("askAIGlobalTokenDays", { day, shard, tokens: after })

  const share = ALARM.tokensPerDay / GLOBAL_TOKEN_SHARDS
  const crossed = ALARM.warnAtFractions.filter((fraction) => before < fraction * share && after >= fraction * share)
  if (!crossed.length) return
  const shards = await ctx.db
    .query("askAIGlobalTokenDays")
    .withIndex("by_day_shard", (q) => q.eq("day", day))
    .take(GLOBAL_TOKEN_SHARDS)
  const total = shards.reduce((sum, entry) => sum + entry.tokens, 0)
  for (const fraction of crossed) {
    if (total < fraction * ALARM.tokensPerDay) continue
    const raised = await ctx.db
      .query("askAIGlobalTokenAlarms")
      .withIndex("by_day_fraction", (q) => q.eq("day", day).eq("fraction", fraction))
      .first()
    if (raised) continue
    await ctx.db.insert("askAIGlobalTokenAlarms", { day, fraction, tokens: total, at: now })
    console.error(
      `[ask-ai-cost-alarm] Ask AI reserved ${total} tokens today (UTC), ${Math.round(fraction * 100)}% of the ${ALARM.tokensPerDay} a day sized for ${ALARM.expectedMessagesPerDay} messages. Nobody is blocked; check the model spend.`,
    )
  }
}
