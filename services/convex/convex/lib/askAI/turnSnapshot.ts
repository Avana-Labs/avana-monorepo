// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import type { Infer } from "convex/values"
import type { Doc, Id } from "../../_generated/dataModel"
import type { MutationCtx, QueryCtx } from "../../_generated/server"
import type { pageMarketsValidator, sandboxSnapshotValidator } from "./sandboxSnapshot"

/**
 * What the asker's tab sent with a question: its positions and its market rows, up to hundreds of kilobytes. They live
 * beside the turn (`askAITurnSnapshots`), so a queue, a search or a count of turns never reads them.
 */
export type TurnSnapshot = {
  sandboxSnapshot?: Infer<typeof sandboxSnapshotValidator>
  pageMarkets?: Infer<typeof pageMarketsValidator>
}

export async function saveTurnSnapshot(ctx: MutationCtx, turnId: Id<"askAITurns">, snapshot: TurnSnapshot) {
  if (snapshot.sandboxSnapshot || snapshot.pageMarkets) await ctx.db.insert("askAITurnSnapshots", { turnId, ...snapshot })
}

/** The turn's snapshot. A turn asked before the table was added carries its own. */
export async function turnSnapshot(ctx: Pick<QueryCtx, "db">, turn: Doc<"askAITurns">): Promise<TurnSnapshot> {
  const row =
    turn.sandboxSnapshot || turn.pageMarkets
      ? turn
      : await ctx.db.query("askAITurnSnapshots").withIndex("by_turn", (q) => q.eq("turnId", turn._id)).unique()
  return {
    ...(row?.sandboxSnapshot ? { sandboxSnapshot: row.sandboxSnapshot } : {}),
    ...(row?.pageMarkets ? { pageMarkets: row.pageMarkets } : {}),
  }
}
