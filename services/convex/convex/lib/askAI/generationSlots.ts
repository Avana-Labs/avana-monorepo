// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx } from "../../_generated/server"

/**
 * How many answers generate at once, app-wide, as one small row per answer spread over shards. Counting the running
 * turns themselves read every one of them, positions and all, for each new answer, and any of them changing made that
 * start run again. A start reads one shard, so only the starts and ends that share it can meet.
 *
 * Sized for 500,000 messages a day (10,000 people × 50): at ~15 s an answer that is ~90 at once on average, so 1,000
 * leaves room for launch peaks. Never a refusal: a turn without a slot waits in its queue (askAI.claimQueuedTurn).
 */
export const SLOT_SHARDS = 50
export const SLOTS_PER_SHARD = 20
/** Shards a start looks in before it waits: with one in five slots free, three full ones in a row are rare. */
const SHARDS_TRIED = 3
/** A running turn quiet for this long is dead, whatever its row says: twice the watchdog's 90 s. */
export const SLOT_LOST_MS = 3 * 60_000

/** Takes a slot for the turn, or false when the shards it looked in are full of live answers. */
export async function takeGenerationSlot(ctx: MutationCtx, turnId: Id<"askAITurns">, now = Date.now()): Promise<boolean> {
  const first = Math.floor(Math.random() * SLOT_SHARDS)
  for (let step = 0; step < SHARDS_TRIED; step += 1) {
    const shard = (first + step) % SLOT_SHARDS
    const held = await ctx.db
      .query("askAIGenerationSlots")
      .withIndex("by_shard", (q) => q.eq("shard", shard))
      .take(SLOTS_PER_SHARD)
    if (held.length === SLOTS_PER_SHARD && !(await freeLostSlots(ctx, held, now))) continue
    await ctx.db.insert("askAIGenerationSlots", { shard, turnId, takenAt: now })
    return true
  }
  return false
}

/** Gives the turn's slot back; called wherever a running turn ends. A turn from before slots has none. */
export async function releaseGenerationSlot(ctx: MutationCtx, turnId: Id<"askAITurns">) {
  const held = await ctx.db
    .query("askAIGenerationSlots")
    .withIndex("by_turn", (q) => q.eq("turnId", turnId))
    .collect()
  for (const slot of held) await ctx.db.delete(slot._id)
}

/** A full shard frees the slots of turns that ended or died without giving theirs back, so a leak never blocks people. */
async function freeLostSlots(ctx: MutationCtx, held: readonly Doc<"askAIGenerationSlots">[], now: number): Promise<boolean> {
  let freed = false
  for (const slot of held) {
    const turn = await ctx.db.get(slot.turnId)
    if (turn?.status === "running" && now - Math.max(turn.updatedAt, turn.lastProgressAt ?? 0) < SLOT_LOST_MS) continue
    await ctx.db.delete(slot._id)
    freed = true
  }
  return freed
}
