import { roundBps } from "@/convex/lib/fees"
import { codedError } from "../codedError"
import { v } from "../values"
import { mutation, query, type MutationCtx, type QueryCtx } from "../_generated/server"
import { getAuthedWallet, requireSandboxWallet } from "./auth"
import { requireSandboxWalletForWrite } from "../writeRateLimit"
import { deriveClaimAmountUsd } from "./rewards_catalog"
import { seededStakeAt, sessionStart as historyStart, starterSwapRow } from "./transactions"
import { referralMilestones, sandboxInvitees, sandboxLeaderboard, sandboxReferralCode } from "./referralNetwork"
import {
  SANDBOX_CLIENT_QUESTS,
  SANDBOX_PIN_QUESTS,
  SANDBOX_QUEST_POINTS,
  SANDBOX_REDEMPTION,
  sandboxPointAwards,
  sandboxPointsHistory,
  sandboxPointsSummary,
  type PointsRedemption,
} from "./rewardsPoints"

const MAX_REWARD_EVENTS = 10_000
const MAX_REWARD_CLAIMS = 64
const MAX_REWARD_TEXT = 200

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function boundedText(value: unknown) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_REWARD_TEXT
}

function parseRewardsState(stateJson: string, wallet: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(stateJson)
  } catch {
    throw codedError("INVALID_REWARDS_STATE")
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.events) || !Array.isArray(parsed.claims)) {
    throw codedError("INVALID_REWARDS_STATE")
  }
  if (parsed.events.length > MAX_REWARD_EVENTS || parsed.claims.length > MAX_REWARD_CLAIMS) {
    throw codedError("REWARDS_STATE_TOO_LARGE")
  }
  for (const event of parsed.events) {
    if (
      !isRecord(event) ||
      !boundedText(event.id) ||
      !boundedText(event.type) ||
      !boundedText(event.product) ||
      typeof event.wallet !== "string" ||
      event.wallet.toLowerCase() !== wallet ||
      typeof event.timestamp !== "number" ||
      !Number.isFinite(event.timestamp)
    ) {
      throw codedError("INVALID_REWARDS_STATE")
    }
    if (event.amountUsd !== undefined && (typeof event.amountUsd !== "number" || !Number.isFinite(event.amountUsd))) {
      throw codedError("INVALID_REWARDS_STATE")
    }
    for (const field of [event.marketId, event.referredWallet]) {
      if (field !== undefined && !boundedText(field)) throw codedError("INVALID_REWARDS_STATE")
    }
  }
  for (const claim of parsed.claims) {
    if (
      !isRecord(claim) ||
      !boundedText(claim.claimId) ||
      !boundedText(claim.taskId) ||
      !boundedText(claim.syntheticTxHash) ||
      typeof claim.wallet !== "string" ||
      claim.wallet.toLowerCase() !== wallet ||
      claim.rewardSymbol !== "AVA" ||
      claim.status !== "confirmed" ||
      typeof claim.amount !== "number" ||
      !Number.isFinite(claim.amount) ||
      claim.amount !== deriveClaimAmountUsd([claim.taskId as string]) ||
      typeof claim.claimedAt !== "number" ||
      !Number.isFinite(claim.claimedAt)
    ) {
      throw codedError("INVALID_REWARDS_STATE")
    }
  }
  return parsed as JsonRecord & { events: JsonRecord[]; claims: JsonRecord[] }
}

export const getState = query({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    return ctx.db
      .query("sandboxRewards")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique()
  },
})

export const saveState = mutation({
  args: {
    wallet: v.string(),
    stateJson: v.string(),
    expectedRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWalletForWrite(ctx, args.wallet)
    if (args.stateJson.length > 1_000_000) throw codedError("REWARDS_STATE_TOO_LARGE")
    const parsed = parseRewardsState(args.stateJson, wallet)
    const existing = await ctx.db
      .query("sandboxRewards")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique()
    // Claims already in the stored row were checked against a successful rewards
    // transaction by the write that first persisted them, so re-checking them re-reads up
    // to 500 transaction rows on EVERY save. That scan is the dominant database-I/O cost
    // of this mutation (~458 MB across ~38k calls, ~12 KB each) and it re-proves something
    // already proven, so only the delta is verified. A stored row we cannot parse proves
    // nothing, so it falls back to verifying every incoming claim.
    let alreadyPersisted = new Set<string>()
    if (existing) {
      try {
        alreadyPersisted = new Set(
          parseRewardsState(existing.stateJson, wallet).claims.map((claim) => claim.taskId as string),
        )
      } catch {
        // Leave the set empty — every incoming claim is verified below.
      }
    }
    const unverifiedClaims = parsed.claims.filter((claim) => !alreadyPersisted.has(claim.taskId as string))
    if (unverifiedClaims.length > 0) {
      const authorizedClaims = new Set<string>()
      const rewardTransactions = await ctx.db
        .query("transactions")
        .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet))
        .order("desc")
        .take(500)
      for (const transaction of rewardTransactions) {
        if (transaction.product !== "rewards" || transaction.status !== "success") continue
        for (const taskId of transaction.claimedTaskIds ?? []) authorizedClaims.add(taskId)
      }
      for (const claim of unverifiedClaims) {
        if (!authorizedClaims.has(claim.taskId as string)) throw codedError("UNAUTHORIZED_REWARD_CLAIM")
      }
    }
    const updatedAt = Date.now()
    if (existing) {
      const currentRevision = existing.revision ?? 0
      if (args.expectedRevision == null) {
        throw codedError("REVISION_REQUIRED: rewards state already exists; reload it and submit its expectedRevision.")
      }
      if (args.expectedRevision !== currentRevision) {
        return { id: existing._id, revision: currentRevision, stale: true }
      }
      const revision = currentRevision + 1
      await ctx.db.patch(existing._id, { stateJson: args.stateJson, updatedAt, revision })
      return { id: existing._id, revision, stale: false }
    }
    const id = await ctx.db.insert("sandboxRewards", {
      wallet,
      stateJson: args.stateJson,
      updatedAt,
      revision: 0,
    })
    return { id, revision: 0, stale: false }
  },
})

// ---- Points: the app's Rewards page ------------------------------------------------------------------------------
// The state above holds the Sandbox's own AVA reward tasks. The app's Rewards page reads points instead, kept the way
// services/convex keeps them on a chain (wallet/rewards.ts, wallet/referrals.ts, wallet/redemptions.ts); the functions
// below answer it for the Sandbox wallet (app/lib/sandbox-mode/translations.ts maps the app's paths to them).

const DAY_MS = 86_400_000

/**
 * The two tables the Rewards page writes. `sandboxPointAwards` holds a quest the page completed itself (reading the
 * risk primer, copying the invite link, pinning a market): { wallet, questId, points, at }, once per quest.
 * `sandboxRedemptions` holds points spent on a fee discount: { wallet, points, bps, startsAt, endsAt }. A wallet has a
 * handful of rows in each, so they are read by a filter, without an index. The points of the wallet's product actions
 * and seeded referrals are worked out from its history, so they need no row.
 */
const POINT_AWARDS = "sandboxPointAwards"
const REDEMPTIONS = "sandboxRedemptions"

/** What the wallet's points are worked out from: its history, its seeded referrals and its Rewards page actions. */
export async function readPointsLedger(ctx: Pick<QueryCtx, "db">, wallet: string, nowMs: number) {
  const [transactions, firstActivity, profile, questAwards, redemptionRows] = await Promise.all([
    ctx.db
      .query("transactions")
      .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("sandboxActivity")
      .withIndex("by_wallet_at", (q) => q.eq("wallet", wallet))
      .first(),
    ctx.db
      .query("sandboxProfiles")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .unique(),
    ctx.db
      .query(POINT_AWARDS)
      .filter((q) => q.eq(q.field("wallet"), wallet))
      .collect(),
    ctx.db
      .query(REDEMPTIONS)
      .filter((q) => q.eq(q.field("wallet"), wallet))
      .collect(),
  ])
  // The starter history is dated over the weeks before the session began, so the wallet joined at its first action.
  const firsts = [transactions[0]?.at, firstActivity?.at, profile?.createdAt].filter(
    (at): at is number => typeof at === "number" && Number.isFinite(at) && at > 0,
  )
  const sinceMs = firsts.length > 0 ? Math.min(...firsts) : null
  const sessionStart = Math.min(profile?.onboardedAt ?? nowMs, nowMs)
  const invitees = sinceMs === null ? [] : sandboxInvitees(wallet, sinceMs, sessionStart)
  const redemptions: PointsRedemption[] = redemptionRows.map((row) => ({
    id: String(row._id),
    points: row.points,
    bps: row.bps,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
  }))
  const starterSwapAt = historyStart(transactions).startAt
  const awards = sandboxPointAwards({
    sinceMs,
    // No action happens after it was recorded, so a row dated later than it was written counts from when it was
    // written: the starter history's last Loop is dated about a day after the session starts, which would put a
    // future row in the history and let a redemption made today discount its fee.
    // The starter swap is shown in Activity without a stored row, so it is added here too: else "Make your first
    // swap" read not earned beside a filled swap in Activity.
    transactions: [
      // A starter Umbrella stake counts from when Activity dates it (`seededStakeAt`), not from the session's start.
      ...transactions.map((row) => ({ ...row, at: Math.min(seededStakeAt(row), Math.floor(row._creationTime)) })),
      ...(starterSwapAt > 0 ? [starterSwapRow(starterSwapAt)] : []),
    ],
    questAwards: questAwards.map((row) => ({ questId: row.questId, at: row.at })),
    redemptions,
    referrals: referralMilestones(invitees),
  })
  return { sinceMs, invitees, redemptions, awards, summary: sandboxPointsSummary(awards, redemptions, sinceMs, nowMs) }
}

function referralCounts(invitees: ReadonlyArray<{ activatedAt: number | null }>) {
  return { invited: invitees.length, active: invitees.filter((invitee) => invitee.activatedAt !== null).length }
}

/** The wallet's points for the Rewards page (`wallet.rewards.summary`). */
export const getPoints = query({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    return (await readPointsLedger(ctx, wallet, Date.now())).summary
  },
})

/** The wallet's point awards and redemptions, newest first, a page at a time (`wallet.rewards.history`). */
export const listPointsHistory = query({
  args: {
    wallet: v.string(),
    paginationOpts: v.object({ numItems: v.number(), cursor: v.union(v.string(), v.null()) }),
  },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const ledger = await readPointsLedger(ctx, wallet, Date.now())
    return sandboxPointsHistory(ledger.awards, ledger.redemptions, args.paginationOpts)
  },
})

/** The wallet's invite code and the friends it invited, newest first, with what each did (`wallet.referrals.summary`). */
export const getReferrals = query({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    const { invitees } = await readPointsLedger(ctx, wallet, Date.now())
    return { code: sandboxReferralCode(wallet), ...referralCounts(invitees), invitees: [...invitees].reverse() }
  },
})

/** The referral leaderboard, the Sandbox wallet ranked among the seeded referrers (`wallet.referrals.leaderboard`). */
export const getReferralLeaderboard = query({
  args: { wallet: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const wallet = await getAuthedWallet(ctx)
    if (!wallet) return { rows: [], me: null }
    const { invitees } = await readPointsLedger(ctx, wallet, Date.now())
    return sandboxLeaderboard(wallet, referralCounts(invitees), args.wallet ?? null)
  },
})

/** Records a quest once; false when the wallet already completed it, by its history or an earlier record. */
async function awardQuestOnce(ctx: Pick<MutationCtx, "db">, wallet: string, questId: string): Promise<boolean> {
  const now = Date.now()
  const { summary } = await readPointsLedger(ctx, wallet, now)
  if (summary.completedQuests.includes(questId)) return false
  await ctx.db.insert(POINT_AWARDS, { wallet, questId, points: SANDBOX_QUEST_POINTS[questId]!, at: now })
  return true
}

/** A quest the Rewards page saw (`wallet.clientQuests.record`): reading the risk primer, copying the invite link. */
export const recordQuest = mutation({
  args: { wallet: v.string(), questId: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWalletForWrite(ctx, args.wallet)
    if (!SANDBOX_CLIENT_QUESTS.has(args.questId)) throw codedError("INVALID_QUEST: unknown quest")
    return { awarded: await awardQuestOnce(ctx, wallet, args.questId) }
  },
})

/**
 * A market pinned to watch (`wallet.pinnedMarkets.pin`): the first pin of each kind completes its quest. The Sandbox
 * keeps no watchlist, so nothing else is stored.
 */
export const pinMarket = mutation({
  args: { wallet: v.string(), scope: v.union(v.literal("lend"), v.literal("pool")), slug: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWalletForWrite(ctx, args.wallet)
    const questId = SANDBOX_PIN_QUESTS[args.scope]
    if (!questId) throw codedError("INVALID_PIN: market scope")
    if (args.slug.length === 0 || args.slug.length > 96) throw codedError("INVALID_PIN: market slug")
    return { awarded: await awardQuestOnce(ctx, wallet, questId) }
  },
})

/**
 * Spends points for the temporary fee discount (`wallet.redemptions.redeem`), within the wallet's points and the cap
 * on the discount it may hold at once, by the same rules as services/convex lib/redemption.ts.
 */
export const redeemPoints = mutation({
  args: { wallet: v.string(), steps: v.number() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWalletForWrite(ctx, args.wallet)
    const { steps } = args
    if (!Number.isInteger(steps) || steps < 1 || steps > 100) throw codedError("INVALID_REDEMPTION: steps")
    const now = Date.now()
    const { sinceMs, summary } = await readPointsLedger(ctx, wallet, now)
    if (sinceMs === null) throw codedError("NO_MEMBERSHIP: a first action is needed before points can be redeemed")
    const rules = SANDBOX_REDEMPTION
    const points = steps * rules.pointsPerStep
    const bps = roundBps(steps * rules.bpsPerStep)
    if (points > summary.availablePoints) throw codedError("INSUFFICIENT_POINTS: not enough points")
    const held = summary.activeRedemptions.reduce((sum, redemption) => sum + redemption.bps, 0)
    if (roundBps(held + bps) > rules.maxBps) throw codedError("REDEMPTION_CAP: the discount limit is reached")
    const endsAt = now + rules.days * DAY_MS
    await ctx.db.insert(REDEMPTIONS, { wallet, points, bps, startsAt: now, endsAt })
    return { points, bps, endsAt }
  },
})
