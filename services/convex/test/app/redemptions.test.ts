// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Redeeming points for a temporary fee discount: spent for good, within the balance and the cap, counted in the wallet's
// discount only while it lasts, with the rules in one config value.
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import { DEFAULT_REDEMPTION, checkRedemptionRules, discountBpsOf } from "../../convex/lib/redemption"
import { noteFirstSeen } from "../../convex/lib/membership"
import { awardPoints } from "../../convex/lib/rewards"
import schema from "../../convex/schema"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0xAbC0000000000000000000000000000000000001"
const OTHER = "0xAbC0000000000000000000000000000000000002"
const DAY = 86_400_000

/** A member of 400 days: 1,300 tenure points and the full 3 bps tenure discount, plus `extra` quest points. */
async function member(extra = 0) {
  const t = convexTest(schema, modules)
  await t.run(async (ctx) => {
    await noteFirstSeen(ctx, WALLET, Date.now() - 400 * DAY, "onchain")
    if (extra > 0) await awardPoints(ctx, { wallet: WALLET, kind: "quest", key: "quest:x", points: extra, at: 1 })
  })
  return { t, asUser: t.withIdentity({ subject: WALLET }) }
}

describe("redemption rules", () => {
  test("default to blocks of 100 points for 0.2 bps over 30 days, at most 2 bps at once", () => {
    expect(DEFAULT_REDEMPTION).toEqual({ pointsPerStep: 100, bpsPerStep: 0.2, days: 30, maxBps: 2 })
    expect(() => checkRedemptionRules(DEFAULT_REDEMPTION, 10)).not.toThrow()
    expect(() => checkRedemptionRules({ ...DEFAULT_REDEMPTION, maxBps: 6 }, 10)).not.toThrow()
    expect(() => checkRedemptionRules({ ...DEFAULT_REDEMPTION, maxBps: 7 }, 10)).toThrow(/below the 10 bps base fee/)
    expect(() => checkRedemptionRules({ ...DEFAULT_REDEMPTION, maxBps: 7 }, 12)).not.toThrow()
    expect(() => checkRedemptionRules({ ...DEFAULT_REDEMPTION, days: 0 }, 10)).toThrow()
    expect(() => checkRedemptionRules({ ...DEFAULT_REDEMPTION, bpsPerStep: 0.25 }, 10)).toThrow(/tenths/)
  })
})

describe("redeeming points", () => {
  test("spends the points, starts the discount and counts it with the tenure discount", async () => {
    const { t, asUser } = await member()
    const before = Date.now()
    const r = await asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 10 })
    expect(r).toMatchObject({ points: 1000, bps: 2 })
    expect(r.endsAt).toBeGreaterThanOrEqual(before + 30 * DAY)
    const summary = await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET })
    expect(summary).toMatchObject({ earnedPoints: 1300, redeemedPoints: 1000, availablePoints: 300, activeRedemptions: [{ bps: 2, endsAt: r.endsAt }] })
    expect(summary.redemption).toEqual(DEFAULT_REDEMPTION)
    expect(await asUser.query(api.wallet.membership.get, { wallet: WALLET })).toMatchObject({ discountBps: 3 + 2 })
  })

  test("redeems 100 points at any time, one block after another up to the cap, with no float drift", async () => {
    const { t, asUser } = await member()
    const bps: number[] = []
    for (let block = 1; block <= 10; block += 1) {
      expect(await asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).toMatchObject({ points: 100, bps: 0.2 })
      bps.push(await t.run((ctx) => discountBpsOf(ctx, WALLET, Date.now())))
    }
    expect(bps).toEqual([3.2, 3.4, 3.6, 3.8, 4, 4.2, 4.4, 4.6, 4.8, 5])
    await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).rejects.toThrow(/REDEMPTION_CAP/)
    expect(await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET })).toMatchObject({ redeemedPoints: 1000, availablePoints: 300 })
  })

  test("a redemption made under the 1,000 point rule keeps its 2 bps to its end, and fills the cap until then", async () => {
    const { t, asUser } = await member()
    const endsAt = Date.now() + 5 * DAY
    await t.run((ctx) => ctx.db.insert("rewardRedemptions", { wallet: WALLET.toLowerCase(), points: 1000, bps: 2, startsAt: 1, endsAt }))
    expect(await t.run((ctx) => discountBpsOf(ctx, WALLET, Date.now()))).toBe(3 + 2)
    await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).rejects.toThrow(/REDEMPTION_CAP/)
    expect(await t.run((ctx) => discountBpsOf(ctx, WALLET, endsAt + 1))).toBe(3)
  })

  test("refuses more than the balance, more than the cap, a bad step count, a wallet without membership", async () => {
    const { t, asUser } = await member(3_000)
    await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 50 })).rejects.toThrow(/INSUFFICIENT_POINTS/)
    await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 11 })).rejects.toThrow(/REDEMPTION_CAP/)
    await asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 10 })
    await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).rejects.toThrow(/REDEMPTION_CAP/)
    for (const steps of [0, 101, 1.5]) await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps })).rejects.toThrow(/INVALID_REDEMPTION/)
    await t.run((ctx) => awardPoints(ctx, { wallet: OTHER, kind: "quest", key: "quest:y", points: 5_000, at: 1 }))
    await expect(t.withIdentity({ subject: OTHER }).mutation(api.wallet.redemptions.redeem, { wallet: OTHER, steps: 1 })).rejects.toThrow(/NO_MEMBERSHIP/)
    expect(await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.summary, { wallet: WALLET })).toMatchObject({ redeemedPoints: 1000 })
  })

  test("needs the signed-in wallet", async () => {
    const { t } = await member()
    await expect(t.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(t.withIdentity({ subject: OTHER }).mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).rejects.toThrow(/WALLET_MISMATCH/)
  })

  test("an ended redemption no longer counts in the discount or the cap, and its points stay spent", async () => {
    const { t, asUser } = await member(3_000)
    await t.run(async (ctx) => {
      await ctx.db.insert("rewardRedemptions", { wallet: WALLET.toLowerCase(), points: 1000, bps: 2, startsAt: 1, endsAt: Date.now() - 1 })
      await ctx.db.insert("rewardTotals", { wallet: "0xdead", questPoints: 0, feePoints: 0, questIds: [], updatedAt: 0 })
    })
    expect(await t.run((ctx) => discountBpsOf(ctx, WALLET, Date.now()))).toBe(3)
    await asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 10 })
    expect(await t.run((ctx) => discountBpsOf(ctx, WALLET, Date.now()))).toBe(3 + 2)
    expect(await t.run((ctx) => discountBpsOf(ctx, WALLET, Date.now() + 31 * DAY))).toBe(3)
    expect(await t.run((ctx) => discountBpsOf(ctx, OTHER, Date.now()))).toBe(0)
  })

  test("follows the rules set in feeConfig", async () => {
    const { t, asUser } = await member(10_000)
    const fee = { enabled: true, defaultBps: 10, actionBps: {}, exemptActions: [], maxFeeUsd: null }
    await t.mutation(internal.frontendFee.setConfig, { ...fee, redemption: { pointsPerStep: 500, bpsPerStep: 1, days: 7, maxBps: 2 } })
    const r = await asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 2 })
    expect(r).toMatchObject({ points: 1000, bps: 2 })
    expect(r.endsAt - Date.now()).toBeLessThanOrEqual(7 * DAY)
    await expect(asUser.mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 1 })).rejects.toThrow(/REDEMPTION_CAP/)
    await expect(t.mutation(internal.frontendFee.setConfig, { ...fee, redemption: { pointsPerStep: 500, bpsPerStep: 1, days: 7, maxBps: 7 } })).rejects.toThrow(/base fee/)
  })
})
