import { DEFAULT_FEE_RULES, feeBpsFor, roundBps, tenureDiscountBps, type FeeAction } from "@/convex/lib/fees"
import { DEFAULT_REDEMPTION, type RedemptionRules } from "@/convex/lib/redemptionRules"

/**
 * The Sandbox wallet's reward points, worked out the way services/convex awards them on a chain (lib/rewards.ts,
 * lib/clientQuests.ts, lib/referrals.ts, lib/redemption.ts), so the Rewards page reads the same figures in every mode:
 * - its simulated transactions, the starter history included, complete the first-action quests and earn 1 point per
 *   $1 of the front-end fee they were quoted at;
 * - its seeded referrals complete the referral quests;
 * - the Rewards page's own actions (reading the primer, copying the invite link, pinning a market) complete the
 *   client quests;
 * - redemptions spend points for a temporary fee discount.
 * Points are not a token and move nothing.
 */

/** Points of each quest, by the app's quest ids (app/lib/data/rewards/quests.ts), as services/convex awards them. */
export const SANDBOX_QUEST_POINTS: Readonly<Record<string, number>> = {
  "connect-wallet": 25,
  "review-risk-basics": 15,
  "favorite-market": 20,
  "favorite-lend-market": 20,
  "share-referral-link": 15,
  "first-lend-deposit": 40,
  "supply-500-lend": 100,
  "first-borrow": 50,
  "first-repay": 30,
  "pledge-uniswap-v3-position": 60,
  "first-swap": 125,
  "stake-umbrella": 200,
  "first-loop": 300,
  "invite-first-wallet": 40,
  "bring-3-active-users": 150,
}

/** Quests the Rewards page records itself; services/convex accepts the same ones (`isClientQuest`). */
export const SANDBOX_CLIENT_QUESTS: ReadonlySet<string> = new Set(["connect-wallet", "review-risk-basics", "share-referral-link"])

/** The quest a pin completes, by the pinned market's scope. */
export const SANDBOX_PIN_QUESTS = { pool: "favorite-market", lend: "favorite-lend-market" } as const

/** The redemption rules: the Sandbox has no fee config of its own, so the defaults of services/convex apply. */
export const SANDBOX_REDEMPTION: RedemptionRules = DEFAULT_REDEMPTION

/** Lend supply that completes the volume quest, in USD (services/convex SUPPLY_QUEST_USD). */
const SUPPLY_QUEST_USD = 500
const TENURE_POINTS_PER_PERIOD = 100
const TENURE_PERIOD_DAYS = 30
const DAY_MS = 86_400_000

/** The front-end fee action of each simulated transaction (product and kind); a kind not listed pays no fee. */
const FEE_ACTION_OF: Readonly<Record<string, FeeAction>> = {
  "lend:deposit": "supply",
  "lend:withdraw": "withdraw",
  "borrow:deposit": "pledge",
  "borrow:withdraw": "withdrawCollateral",
  "borrow:borrow": "borrow",
  "borrow:repay": "repay",
  "borrow:claim": "claimFees",
  "multiply:multiply": "loop",
  "multiply:deleverage": "deleverage",
  "multiply:close": "close",
  "swap:swap": "swap",
  "umbrella:stake": "stake",
  "umbrella:unstake": "unstake",
  "umbrella:claim": "claimRewards",
}

export type PointsTransaction = {
  product: string
  kind: string
  status: string
  amountUsd: number
  /** The fee the action charged, when its row recorded it. */
  feeUsd?: number
  at: number
  syntheticTxHash: string
}

export type PointsRedemption = { id: string; points: number; bps: number; startsAt: number; endsAt: number }

/** A point award: a quest (`quest:<id>`) or the fee of one transaction (`fee:sandbox:<hash>`), as services/convex keys them. */
export type PointAward = { kind: "quest" | "fee"; key: string; points: number; at: number; questId?: string }

export type PointsHistoryRow = {
  kind: "quest" | "fee" | "redemption"
  key: string
  points: number
  at: number
  bps?: number
  endsAt?: number
}

export type PointsSummary = {
  earnedPoints: number
  tenurePoints: number
  questPoints: number
  feePoints: number
  completedQuests: string[]
  historyChecked: true
  redeemedPoints: number
  availablePoints: number
  redemption: RedemptionRules
  activeRedemptions: { bps: number; endsAt: number }[]
}

/** Points of tenure: 100 for each full 30 days since the wallet's first action, as services/convex counts them. */
export function tenurePoints(sinceMs: number | null, nowMs: number): number {
  if (sinceMs === null) return 0
  const periods = Math.floor((nowMs - sinceMs) / (TENURE_PERIOD_DAYS * DAY_MS))
  return periods > 0 ? periods * TENURE_POINTS_PER_PERIOD : 0
}

/** The bps off the fee at `at`: the wallet's tenure discount and the redemptions it held then. */
function discountBpsAt(at: number, sinceMs: number | null, redemptions: readonly PointsRedemption[]): number {
  const tenure = sinceMs === null ? 0 : tenureDiscountBps(sinceMs, at)
  const redeemed = redemptions.filter((r) => r.startsAt <= at && at < r.endsAt).reduce((sum, r) => sum + r.bps, 0)
  return roundBps(tenure + redeemed)
}

/**
 * Every award the wallet has earned, oldest first: one per completed quest (dated by the action that completed it)
 * and one per transaction whose fee came to a whole point or more.
 */
export function sandboxPointAwards(input: {
  /** The wallet's first action, which counts as connecting it; null for a wallet with no history. */
  sinceMs: number | null
  transactions: readonly PointsTransaction[]
  /** Quests the Rewards page recorded, with when. */
  questAwards: readonly { questId: string; at: number }[]
  redemptions: readonly PointsRedemption[]
  referrals: { firstInviteAt: number | null; thirdActiveAt: number | null }
}): PointAward[] {
  const completedAt = new Map<string, number>()
  const complete = (questId: string, at: number | null) => {
    if (at === null || !Number.isFinite(at) || !Object.hasOwn(SANDBOX_QUEST_POINTS, questId)) return
    const earlier = completedAt.get(questId)
    if (earlier === undefined || at < earlier) completedAt.set(questId, at)
  }
  complete("connect-wallet", input.sinceMs)

  // One fee award per transaction hash, like services/convex (`fee:<chain>:<tx>`): a batch's rows share their hash.
  const feeUsdByHash = new Map<string, { usd: number; at: number }>()
  let suppliedUsd = 0
  for (const tx of [...input.transactions].sort((a, b) => a.at - b.at)) {
    if (tx.status !== "success") continue
    const amountUsd = Number.isFinite(tx.amountUsd) ? Math.max(0, tx.amountUsd) : 0
    if (tx.product === "lend" && tx.kind === "deposit") {
      complete("first-lend-deposit", tx.at)
      suppliedUsd += amountUsd
      if (suppliedUsd >= SUPPLY_QUEST_USD) complete("supply-500-lend", tx.at)
    }
    if (tx.product === "borrow" && tx.kind === "deposit") complete("pledge-uniswap-v3-position", tx.at)
    if (tx.product === "borrow" && tx.kind === "borrow") complete("first-borrow", tx.at)
    if (tx.product === "borrow" && tx.kind === "repay") complete("first-repay", tx.at)
    if (tx.product === "swap" && tx.kind === "swap") complete("first-swap", tx.at)
    if (tx.product === "umbrella" && tx.kind === "stake") complete("stake-umbrella", tx.at)
    if (tx.product === "multiply" && tx.kind === "multiply") {
      complete("first-loop", tx.at)
      // A loop borrows its debt: it opens the wallet's first loan too, as on a chain (services/convex
      // `ALSO_QUESTS_OF_INTENT_KIND`). "Open your first loan" read unearned beside $125,000 of Loop debt (23 Dec review).
      complete("first-borrow", tx.at)
    }

    const action = FEE_ACTION_OF[`${tx.product}:${tx.kind}`]
    if (!action) continue
    const rules = { ...DEFAULT_FEE_RULES, memberDiscountBps: discountBpsAt(tx.at, input.sinceMs, input.redemptions) }
    const feeUsd =
      typeof tx.feeUsd === "number" && Number.isFinite(tx.feeUsd) ? Math.max(0, tx.feeUsd) : (amountUsd * feeBpsFor(rules, action)) / 10_000
    const entry = feeUsdByHash.get(tx.syntheticTxHash)
    feeUsdByHash.set(tx.syntheticTxHash, { usd: (entry?.usd ?? 0) + feeUsd, at: Math.min(entry?.at ?? tx.at, tx.at) })
  }
  complete("invite-first-wallet", input.referrals.firstInviteAt)
  complete("bring-3-active-users", input.referrals.thirdActiveAt)
  for (const award of input.questAwards) complete(award.questId, award.at)

  const awards: PointAward[] = [...completedAt].map(([questId, at]) => ({
    kind: "quest",
    key: `quest:${questId}`,
    points: SANDBOX_QUEST_POINTS[questId]!,
    at,
    questId,
  }))
  for (const [hash, fee] of feeUsdByHash) {
    const points = Math.floor(fee.usd)
    if (points > 0) awards.push({ kind: "fee", key: `fee:sandbox:${hash}`, points, at: fee.at })
  }
  return awards.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** The wallet's points as `wallet.rewards.summary` reports them: earned, spent, left to redeem and the discounts held. */
export function sandboxPointsSummary(
  awards: readonly PointAward[],
  redemptions: readonly PointsRedemption[],
  sinceMs: number | null,
  nowMs: number,
): PointsSummary {
  const sum = (kind: PointAward["kind"]) => awards.filter((a) => a.kind === kind).reduce((total, a) => total + a.points, 0)
  const questPoints = sum("quest")
  const feePoints = sum("fee")
  const tenure = tenurePoints(sinceMs, nowMs)
  const earnedPoints = tenure + questPoints + feePoints
  const redeemedPoints = redemptions.reduce((total, r) => total + r.points, 0)
  return {
    earnedPoints,
    tenurePoints: tenure,
    questPoints,
    feePoints,
    completedQuests: awards.flatMap((a) => (a.questId ? [a.questId] : [])),
    historyChecked: true,
    redeemedPoints,
    availablePoints: Math.max(0, earnedPoints - redeemedPoints),
    redemption: SANDBOX_REDEMPTION,
    activeRedemptions: redemptions
      .filter((r) => r.endsAt > nowMs)
      .map((r) => ({ bps: r.bps, endsAt: r.endsAt }))
      .sort((a, b) => a.endsAt - b.endsAt),
  }
}

/**
 * The wallet's reward history newest first, as `wallet.rewards.history` pages it: the awards and the redemptions,
 * merged by time. The cursor is the offset of the next row; every page re-reads after a change, so pages stay in step.
 */
export function sandboxPointsHistory(
  awards: readonly PointAward[],
  redemptions: readonly PointsRedemption[],
  paginationOpts: { numItems: number; cursor: string | null },
): { page: PointsHistoryRow[]; isDone: boolean; continueCursor: string } {
  const rows: PointsHistoryRow[] = [
    ...awards.map((a) => ({ kind: a.kind, key: a.key, points: a.points, at: a.at })),
    ...redemptions.map((r) => ({
      kind: "redemption" as const,
      key: r.id,
      points: r.points,
      at: r.startsAt,
      bps: r.bps,
      endsAt: r.endsAt,
    })),
  ].sort((a, b) => b.at - a.at || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const size = Math.min(Math.max(Math.floor(paginationOpts.numItems) || 1, 1), 100)
  const offset = paginationOpts.cursor === null ? 0 : Number(paginationOpts.cursor)
  const start = Number.isInteger(offset) && offset >= 0 ? offset : 0
  const page = rows.slice(start, start + size)
  const end = start + page.length
  return { page, isDone: end >= rows.length, continueCursor: String(end) }
}
