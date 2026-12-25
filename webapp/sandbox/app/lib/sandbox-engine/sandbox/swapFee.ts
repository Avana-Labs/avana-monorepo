import { DEFAULT_FEE_RULES, feeBpsFor, roundBps, tenureDiscountBps } from "@/convex/lib/fees"
import type { MutationCtx, QueryCtx } from "../_generated/server"

/**
 * The wallet's swap fee now: Avana's rate less its membership discount, worked out as the fee rows show it
 * (`wallet/membership:get`: its tenure since its first login plus the points redemptions it holds).
 */
export async function sandboxSwapFeeBps(ctx: Pick<QueryCtx | MutationCtx, "db">, wallet: string, now: number): Promise<number> {
  const [rewards, redemptions] = await Promise.all([
    ctx.db
      .query("sandboxRewards")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique(),
    ctx.db
      .query("sandboxRedemptions")
      .filter((q) => q.eq(q.field("wallet"), wallet))
      .collect(),
  ])
  let firstLoginAt = NaN
  try {
    firstLoginAt = rewards ? Number((JSON.parse(rewards.stateJson) as { firstLoginAt?: unknown }).firstLoginAt) : NaN
  } catch {
    // An unreadable older row: no membership, so no discount, as the fee rows show.
  }
  if (!(Number.isFinite(firstLoginAt) && firstLoginAt > 0)) return feeBpsFor(DEFAULT_FEE_RULES, "swap")
  const held = redemptions
    .filter((row) => row.startsAt <= now && now < row.endsAt)
    .reduce((sum: number, row) => sum + row.bps, 0)
  return feeBpsFor({ ...DEFAULT_FEE_RULES, memberDiscountBps: roundBps(tenureDiscountBps(firstLoginAt, now) + held) }, "swap")
}
