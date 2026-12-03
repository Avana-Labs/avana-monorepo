import { describe, expect, it } from "vitest"
import { questsByTab } from "@/app/lib/data/rewards/quests"
import {
  referralMilestones,
  sandboxInvitees,
  sandboxLeaderboard,
  sandboxReferralCode,
  seededAddress,
} from "../referralNetwork"
import {
  SANDBOX_QUEST_POINTS,
  sandboxPointAwards,
  sandboxPointsHistory,
  sandboxPointsSummary,
  tenurePoints,
  type PointsRedemption,
  type PointsTransaction,
} from "../rewardsPoints"

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 1)
const WALLET = "0x0000000000000000000000000000000000000a11"
const NO_REFERRALS = { firstInviteAt: null, thirdActiveAt: null }

const tx = (product: string, kind: string, amountUsd: number, day: number, extra: Partial<PointsTransaction> = {}) => ({
  product,
  kind,
  status: "success",
  amountUsd,
  at: T0 + day * DAY,
  syntheticTxHash: `sim-${product}-${kind}-${day}`,
  ...extra,
})

describe("Sandbox points from the wallet's simulated actions", () => {
  it("completes each first-action quest at the action that did it, and connecting at the first action", () => {
    const awards = sandboxPointAwards({
      sinceMs: T0,
      transactions: [
        tx("lend", "deposit", 300, 1),
        tx("lend", "deposit", 300, 2),
        tx("borrow", "deposit", 40_000, 3),
        tx("borrow", "borrow", 1_000, 4),
        tx("borrow", "repay", 500, 5, { status: "failed" }),
      ],
      questAwards: [],
      redemptions: [],
      referrals: NO_REFERRALS,
    })
    const quests = Object.fromEntries(awards.filter((a) => a.kind === "quest").map((a) => [a.questId, a.at]))
    expect(quests).toEqual({
      "connect-wallet": T0,
      "first-lend-deposit": T0 + DAY,
      // $300 + $300 crosses $500 on the second deposit.
      "supply-500-lend": T0 + 2 * DAY,
      "pledge-uniswap-v3-position": T0 + 3 * DAY,
      "first-borrow": T0 + 4 * DAY,
    })
  })

  it("earns 1 point per whole dollar of the 10 bps front-end fee, once per transaction hash", () => {
    const awards = sandboxPointAwards({
      sinceMs: T0,
      transactions: [
        tx("borrow", "deposit", 40_000, 1),
        // A batch: two rows, one hash, one award for their summed fee ($2.50 + $1.00).
        tx("borrow", "borrow", 2_500, 2, { syntheticTxHash: "batch" }),
        tx("borrow", "repay", 1_000, 2, { syntheticTxHash: "batch" }),
        // Under $1 of fee earns nothing; a rewards claim pays no fee.
        tx("swap", "swap", 900, 3),
        tx("rewards", "claim", 50_000, 4),
      ],
      questAwards: [],
      redemptions: [],
      referrals: NO_REFERRALS,
    })
    expect(awards.filter((a) => a.kind === "fee").map((a) => [a.key, a.points])).toEqual([
      ["fee:sandbox:sim-borrow-deposit-1", 40],
      ["fee:sandbox:batch", 3],
    ])
  })

  it("quotes a transaction made while a redemption is held at the discounted rate", () => {
    const redemptions: PointsRedemption[] = [{ id: "r1", points: 1000, bps: 2, startsAt: T0 + 2 * DAY, endsAt: T0 + 32 * DAY }]
    const awards = sandboxPointAwards({
      sinceMs: T0,
      transactions: [tx("lend", "deposit", 10_000, 1), tx("lend", "deposit", 10_000, 3)],
      questAwards: [],
      redemptions,
      referrals: NO_REFERRALS,
    })
    expect(awards.filter((a) => a.kind === "fee").map((a) => a.points)).toEqual([10, 8])
  })

  it("adds the referral and Rewards page quests once each, the earliest record winning", () => {
    const awards = sandboxPointAwards({
      sinceMs: T0,
      transactions: [],
      questAwards: [
        { questId: "review-risk-basics", at: T0 + 5 * DAY },
        { questId: "connect-wallet", at: T0 + 9 * DAY },
        { questId: "not-a-quest", at: T0 },
      ],
      redemptions: [],
      referrals: { firstInviteAt: T0 + DAY, thirdActiveAt: T0 + 7 * DAY },
    })
    expect(awards.map((a) => [a.questId, a.at, a.points])).toEqual([
      ["connect-wallet", T0, 25],
      ["invite-first-wallet", T0 + DAY, 40],
      ["review-risk-basics", T0 + 5 * DAY, 15],
      ["bring-3-active-users", T0 + 7 * DAY, 150],
    ])
  })

  it("pays each quest what the app's Rewards cards show", () => {
    const shown = Object.values(questsByTab({ earned: "Earned" }, new Set())).flat()
    for (const quest of shown) {
      expect(SANDBOX_QUEST_POINTS[quest.id], quest.id).toBe(Number(quest.reward.replace(/[^\d]/g, "")))
    }
    expect(Object.keys(SANDBOX_QUEST_POINTS).sort()).toEqual(shown.map((quest) => quest.id).sort())
  })
})

describe("Sandbox points summary and history", () => {
  const awards = sandboxPointAwards({
    sinceMs: T0,
    transactions: [tx("lend", "deposit", 1_200_000, 1)],
    questAwards: [],
    redemptions: [],
    referrals: NO_REFERRALS,
  })
  const redemption: PointsRedemption = { id: "r1", points: 1000, bps: 2, startsAt: T0 + 2 * DAY, endsAt: T0 + 32 * DAY }

  it("counts earned, spent and available points and the discounts still held", () => {
    // 25 + 40 + 100 quest points and $1,200 of fee.
    expect(sandboxPointsSummary(awards, [], T0, T0 + 3 * DAY)).toMatchObject({
      earnedPoints: 1365,
      questPoints: 165,
      feePoints: 1200,
      tenurePoints: 0,
      availablePoints: 1365,
      activeRedemptions: [],
      completedQuests: ["connect-wallet", "first-lend-deposit", "supply-500-lend"],
    })
    expect(sandboxPointsSummary(awards, [redemption], T0, T0 + 3 * DAY)).toMatchObject({
      redeemedPoints: 1000,
      availablePoints: 365,
      activeRedemptions: [{ bps: 2, endsAt: T0 + 32 * DAY }],
    })
    expect(sandboxPointsSummary(awards, [redemption], T0, T0 + 40 * DAY).activeRedemptions).toEqual([])
  })

  it("adds 100 tenure points per full 30 days since the first action", () => {
    expect(tenurePoints(T0, T0 + 29 * DAY)).toBe(0)
    expect(tenurePoints(T0, T0 + 61 * DAY)).toBe(200)
    expect(tenurePoints(null, T0)).toBe(0)
  })

  it("lists awards and redemptions newest first, a page at a time", () => {
    const first = sandboxPointsHistory(awards, [redemption], { numItems: 2, cursor: null })
    expect(first.page.map((row) => row.kind)).toEqual(["redemption", "fee"])
    expect(first.page[0]).toMatchObject({ key: "r1", points: 1000, bps: 2, endsAt: T0 + 32 * DAY })
    expect(first.isDone).toBe(false)
    const rest = sandboxPointsHistory(awards, [redemption], { numItems: 10, cursor: first.continueCursor })
    expect(rest.page).toHaveLength(3)
    expect(rest.isDone).toBe(true)
    expect([...first.page, ...rest.page].map((row) => row.at)).toEqual(
      [...first.page, ...rest.page].map((row) => row.at).sort((a, b) => b - a),
    )
  })
})

describe("the Sandbox wallet's referral network", () => {
  const start = T0
  const end = T0 + 21 * DAY
  const invitees = sandboxInvitees(WALLET, start, end)

  it("invites five friends inside the wallet's history, three of them active", () => {
    expect(invitees).toHaveLength(5)
    for (const invitee of invitees) {
      expect(invitee.wallet).toMatch(/^0x[0-9a-f]{40}$/)
      expect(invitee.joinedAt).toBeGreaterThanOrEqual(start)
      expect(invitee.activatedAt ?? invitee.joinedAt).toBeLessThanOrEqual(end)
    }
    expect(invitees.filter((invitee) => invitee.activatedAt !== null)).toHaveLength(3)
    expect(new Set(invitees.map((invitee) => invitee.wallet)).size).toBe(5)
    // The same wallet and history give the same network: a reload shows the same friends.
    expect(sandboxInvitees(WALLET, start, end)).toEqual(invitees)
  })

  it("dates the referral quests by the first join and the third activation", () => {
    const { firstInviteAt, thirdActiveAt } = referralMilestones(invitees)
    expect(firstInviteAt).toBe(invitees[0]!.joinedAt)
    expect(thirdActiveAt).toBe(invitees[3]!.activatedAt)
    expect(referralMilestones([])).toEqual({ firstInviteAt: null, thirdActiveAt: null })
  })

  it("gives the wallet a fixed code in the app's invite-code alphabet", () => {
    expect(sandboxReferralCode(WALLET)).toMatch(/^[2-9a-hjkmnp-z]{8}$/)
    expect(sandboxReferralCode(WALLET.toUpperCase().replace("0X", "0x"))).toBe(sandboxReferralCode(WALLET))
    expect(seededAddress("a")).not.toBe(seededAddress("b"))
  })

  it("ranks the wallet among the referrers by active, then invited, ties sharing a rank", () => {
    const board = sandboxLeaderboard(WALLET, { invited: 5, active: 3 }, WALLET)
    expect(board.me).toEqual({ rank: 9, invited: 5, active: 3 })
    expect(board.rows[8]).toMatchObject({ rank: 9, owner: WALLET })
    expect(board.rows.at(-1)).toMatchObject({ invited: 1, active: 0 })
    for (const [index, row] of board.rows.entries()) {
      const previous = board.rows[index - 1]
      if (previous) expect(previous.active > row.active || (previous.active === row.active && previous.invited >= row.invited)).toBe(true)
    }
    const tied = sandboxLeaderboard(WALLET, { invited: 6, active: 4 }, WALLET)
    expect(tied.me?.rank).toBe(8)
    expect(tied.rows.filter((row) => row.rank === 8)).toHaveLength(2)
    expect(sandboxLeaderboard(WALLET, { invited: 5, active: 3 }, seededAddress("someone")).me).toBeNull()
  })
})
