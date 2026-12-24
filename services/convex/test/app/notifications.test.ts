// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Notifications: the preference fields and their bounds, the wallet's list and read state, and each writer (a
// transaction outcome, an imported event, the keeper's health report, a rate change, points reaching a redemption
// step), plus the referral leaderboard, the rewards history and the Ask AI turn choices.

import { convexTest } from "convex-test"
import { getAddress } from "viem"
import { afterEach, describe, expect, test, vi } from "vitest"
import { fixtureHubAsset } from "@avana/services-common/fixtures"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { shortWallet } from "../../convex/lib/format"
import { nextHealthState, rateMoved } from "../../convex/alerts"
import { AAVE_MODEL_TOOLS } from "../../convex/lib/askAI/aaveRouting"
import { applyAskAITurnPreferences, routeAskAITurn } from "../../convex/lib/askAI/domainGate"
import { hmacHex } from "../../convex/lib/keeperHealth"
import { noteFirstSeen } from "../../convex/lib/membership"
import { intentNotice, notificationInLanguage, notifyForLog } from "../../convex/lib/notifications"
import { NOTIFICATION_ACTIONS, NOTIFICATION_BODIES, NOTIFICATION_FIGURE_KEYS, NOTIFICATION_OUTCOMES, NOTIFICATION_TITLES, notificationPhrase } from "../../convex/lib/notificationText"
import { NOTIFICATION_TRANSLATIONS } from "../../convex/lib/notificationTranslations"
import { pushPayload } from "../../convex/wallet/push"
import { alertSettingsFor, DEFAULT_ALERTS } from "../../convex/lib/preferences"
import { activateReferral, attribute, codeOf } from "../../convex/lib/referrals"
import { checkRewardsReady } from "../../convex/lib/redemption"
import { awardPoints } from "../../convex/lib/rewards"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0xabc0000000000000000000000000000000000001"
const OTHER = "0xabc0000000000000000000000000000000000002"
const SPOKE = `0x${"5".repeat(40)}`
const PROXY = `0x${"7".repeat(40)}`
const HASH = `0x${"11".repeat(32)}`
const WAD = 10n ** 18n

const newT = () => convexTest(schema, modules)
const notes = (t: ReturnType<typeof newT>, wallet = WALLET) => t.run((ctx) => ctx.db.query("notifications").withIndex("by_wallet_created", (q) => q.eq("wallet", wallet)).collect())

afterEach(() => {
  delete process.env.KEEPER_HEALTH_SECRET
})

describe("preferences", () => {
  test("bounds the new fields, keeps slippage 0 as Auto and fills alert defaults", async () => {
    const t = convexTest(schema, modules)
    const asUser = t.withIdentity({ subject: WALLET })
    await asUser.mutation(api.wallet.profiles.savePreferences, {
      preferences: { slippageBps: 900, deadlineMinutes: 2, compactNumbers: false, alerts: { ...DEFAULT_ALERTS, healthFactorBelow: 1.3 }, askAiModel: "fast", askAiAaveData: false },
    })
    let p = (await asUser.query(api.wallet.profiles.getMine, {}))!.preferences!
    expect(p).toMatchObject({ slippageBps: 500, deadlineMinutes: 5, compactNumbers: false, askAiModel: "fast", askAiAaveData: false })
    expect(p.alerts!.healthFactorBelow).toBe(1.25)
    await asUser.mutation(api.wallet.profiles.savePreferences, { preferences: { slippageBps: 0, deadlineMinutes: 1000 } })
    p = (await asUser.query(api.wallet.profiles.getMine, {}))!.preferences!
    expect(p.slippageBps).toBeUndefined()
    expect(p.deadlineMinutes).toBe(180)
    expect(alertSettingsFor(null)).toEqual({ healthFactorBelow: 2, liquidationRisk: true, rewardsReady: true, rateChanges: false, transactionUpdates: true })
  })
})

describe("transaction notifications", () => {
  async function withIntent(status: "pending" | "included" = "pending") {
    const t = convexTest(schema, modules)
    const id = await t.run((ctx) =>
      ctx.db.insert("intents", { wallet: WALLET, chainId: 1, txHash: HASH, kind: "borrow", status, submittedAt: Date.now(), open: true, checkedAt: 0, updatedAt: Date.now() }),
    )
    return { t, id }
  }

  test("an intent's outcome notifies once, and the wallet lists, counts, marks and clears its notifications", async () => {
    const { t, id } = await withIntent("included")
    await t.mutation(internal.intents.apply, { id, expected: "included", next: { status: "confirmed" } })
    const rows = await notes(t)
    expect(rows.map((r) => [r.title, r.category, r.kind, r.dedupeKey])).toEqual([["Transaction confirmed", "borrow", "tx", `tx:${HASH}:confirmed`]])
    // The import of the same transaction writes nothing more.
    await t.run((ctx) => notifyForLog(ctx, { kind: "AaveAdapter.Borrowed", chainId: 1, txHash: HASH, at: Date.now(), wallet: WALLET, args: {} }))
    expect(await notes(t)).toHaveLength(1)

    const asUser = t.withIdentity({ subject: WALLET })
    expect(await asUser.query(api.wallet.notifications.unreadCount, { wallet: WALLET })).toBe(1)
    expect(await asUser.query(api.wallet.notifications.list, { wallet: WALLET, category: "earn" })).toEqual([])
    expect((await asUser.query(api.wallet.notifications.list, { wallet: WALLET, search: "CONFIRMED" }))[0]).toMatchObject({ title: "Transaction confirmed", read: false })
    expect(await asUser.mutation(api.wallet.notifications.markAllRead, { wallet: WALLET })).toEqual({ updated: 1 })
    expect(await asUser.query(api.wallet.notifications.unreadCount, { wallet: WALLET })).toBe(0)
    expect(await asUser.mutation(api.wallet.notifications.clearAll, { wallet: WALLET })).toEqual({ deleted: 1 })
    expect(await asUser.query(api.wallet.notifications.list, { wallet: WALLET })).toEqual([])
    await expect(asUser.query(api.wallet.notifications.list, { wallet: OTHER })).rejects.toThrow(/WALLET_MISMATCH/)
    await expect(t.query(api.wallet.notifications.unreadCount, { wallet: WALLET })).rejects.toThrow(/UNAUTHENTICATED/)
  })

  test("transaction updates turned off write nothing; a dropped intent says so", async () => {
    const { t, id } = await withIntent()
    await t.withIdentity({ subject: WALLET }).mutation(api.wallet.profiles.savePreferences, { preferences: { alerts: { ...DEFAULT_ALERTS, transactionUpdates: false } } })
    await t.mutation(internal.intents.apply, { id, expected: "pending", next: { status: "dropped" } })
    expect(await notes(t)).toHaveLength(0)
    const other = await withIntent()
    await other.t.mutation(internal.intents.apply, { id: other.id, expected: "pending", next: { status: "dropped" } })
    expect((await notes(other.t)).map((r) => [r.title, r.dedupeKey])).toEqual([["Transaction failed", `tx:${HASH}:dropped`]])
  })

  test("an imported event without an intent notifies; a liquidation always; an old log never", async () => {
    const t = convexTest(schema, modules)
    const now = Date.now()
    await t.run(async (ctx) => {
      await notifyForLog(ctx, { kind: "AaveSpoke.Supply", chainId: 1, txHash: HASH, at: now, wallet: WALLET, args: {} })
      await notifyForLog(ctx, { kind: "AaveAdapter.Withdrawn", chainId: 1, txHash: `0x${"22".repeat(32)}`, at: now, args: { wallet: WALLET } })
      await notifyForLog(ctx, { kind: "AaveSpoke.Borrow", chainId: 1, txHash: `0x${"33".repeat(32)}`, at: now - 2 * 86_400_000, wallet: WALLET, args: {} })
      await notifyForLog(ctx, { kind: "LiquidationModule.Liquidated", chainId: 1, txHash: `0x${"44".repeat(32)}`, at: now, wallet: WALLET, args: {} })
      await notifyForLog(ctx, { kind: "AaveSpoke.LiquidationCall", chainId: 1, txHash: `0x${"44".repeat(32)}`, at: now, wallet: WALLET, args: {} })
    })
    expect((await notes(t)).map((r) => [r.title, r.body, r.category]).sort()).toEqual([
      ["Deposit confirmed", "Your deposit to Earn is confirmed on chain.", "earn"],
      ["Position liquidated", "One of your borrow positions was liquidated. Open your positions to see what remains.", "positions"],
      ["Position withdrawn", "Your pledged position was withdrawn to your wallet.", "borrow"],
    ])
  })
})

// QA 23 Dec, row 3: bodies were English only ("Supply is confirmed on chain.", "Your supply to Lend …") and the
// Web Push sent the stored English. Bodies are now fixed sentences in the app's words that every reader's language has.
describe("notification text in the reader's language", () => {
  test("an intent's outcome names the action as the app does, never Supply", () => {
    const at = { wallet: WALLET, txHash: HASH }
    expect(intentNotice({ ...at, kind: "supply" }, "confirmed")?.body).toBe("Deposit: confirmed on chain.")
    expect(intentNotice({ ...at, kind: "withdrawCollateral" }, "failed")?.body).toBe("Remove: reverted on chain. No funds moved except the gas fee.")
    expect(intentNotice({ ...at, kind: "repay" }, "dropped")?.body).toBe("Repay: not included on chain and dropped. You can submit it again.")
    expect(intentNotice({ ...at, kind: "something-new" }, "indexed")?.body).toBe("Transaction: confirmed on chain.")
  })

  test("every sentence and action the backend writes is a key every language has, but Loop", () => {
    for (const key of [...NOTIFICATION_TITLES, ...NOTIFICATION_BODIES, ...Object.values(NOTIFICATION_OUTCOMES), ...NOTIFICATION_FIGURE_KEYS]) {
      expect([key, Object.keys(NOTIFICATION_TRANSLATIONS[key] ?? {}).length]).toEqual([key, 13])
    }
    // "Loop" is the product's name in every language, so no dictionary lists it.
    expect(NOTIFICATION_ACTIONS.filter((action) => Object.keys(NOTIFICATION_TRANSLATIONS[action] ?? {}).length < 13)).toEqual(["Loop"])
  })

  test("the push says a notification in the wallet's language, an older row's English too, and figures as written", () => {
    expect(notificationInLanguage({ title: "Deposit confirmed", body: "Your deposit to Earn is confirmed on chain." }, "FR")).toEqual({
      title: "Dépôt confirmé",
      body: NOTIFICATION_TRANSLATIONS["Your deposit to Earn is confirmed on chain."]!.FR,
    })
    // Rows stored before 23 Dec read as today's sentence, in English and in the reader's language.
    expect(notificationInLanguage({ title: "Supply confirmed", body: "Your supply to Lend is confirmed on chain." }, "EN")).toEqual({
      title: "Deposit confirmed",
      body: "Your deposit to Earn is confirmed on chain.",
    })
    expect(notificationInLanguage({ title: "Transaction confirmed", body: "Supply is confirmed on chain." }, undefined).body).toBe("Deposit: confirmed on chain.")
    const es = notificationInLanguage({ title: "Transaction failed", body: "Collateral withdrawal reverted on chain. No funds moved except the gas fee." }, "es")
    expect(es.body).toBe(NOTIFICATION_TRANSLATIONS["{action}: reverted on chain. No funds moved except the gas fee."]!.ES!.replace("{action}", NOTIFICATION_TRANSLATIONS.Remove!.ES!))
    expect(es.body).not.toMatch(/Remove|reverted/)
    expect(notificationInLanguage({ title: "Loop confirmed", body: "Loop: confirmed on chain." }, "DE").body).toBe(
      NOTIFICATION_TRANSLATIONS["{action}: confirmed on chain."]!.DE!.replace("{action}", "Loop"),
    )
    // Sentences with figures translate around them, a rate alert in the app's "deposit rate" words.
    const fr = (key: string) => NOTIFICATION_TRANSLATIONS[key]!.FR!
    expect(notificationInLanguage({ title: "USDC supply rate rose", body: "USDC supply rate rose from 1.62% to 3.00%." }, "FR")).toEqual({
      title: fr("{subject} deposit rate rose").replace("{subject}", "USDC"),
      body: fr("{subject} deposit rate is up to {rate} (was {prev}).").replace("{subject}", "USDC").replace("{rate}", "3.00%").replace("{prev}", "1.62%"),
    })
    expect(notificationInLanguage({ title: "GHO borrow rate fell", body: "GHO borrow rate fell from 5.00% to 4.10%." }, "EN")).toEqual({
      title: "GHO borrow rate fell",
      body: "GHO borrow rate is down to 4.10% (was 5.00%).",
    })
    expect(
      notificationInLanguage(
        { title: "Health factor is low", body: "A borrow position's health factor fell to 1.40, below your alert level of 1.50. Repay or add collateral to lower the risk of liquidation." },
        "DE",
      ).body,
    ).toBe(NOTIFICATION_TRANSLATIONS["A borrow position's health factor fell to {hf}, below your alert level of {level}. Repay or add collateral to lower the risk of liquidation."]!.DE!.replace("{hf}", "1.40").replace("{level}", "1.50"))
    expect(notificationInLanguage({ title: "Liquidation risk", body: "A borrow position's health factor is 1.02. At 1.00 it can be liquidated. Repay or add collateral now." }, "ZH")).toEqual({
      title: "清算风险",
      body: NOTIFICATION_TRANSLATIONS["A borrow position's health factor is {hf}. At 1.00 it can be liquidated. Repay or add collateral now."]!.ZH!.replace("{hf}", "1.02"),
    })
    expect(notificationInLanguage({ title: "Rewards ready to redeem", body: "You have 12,500 AVA. Each 5,000 AVA takes 2 bps off your fees for 30 days." }, "ES").body).toBe(
      "Tienes 12,500 AVA. Cada 5,000 AVA reduce tus comisiones en 2 bps durante 30 días.",
    )
    // Other text, and a language the app does not have, show as written.
    expect(notificationInLanguage({ title: "Liquidation risk", body: "USDT · $1,000.00" }, "XX")).toEqual({ title: "Liquidation risk", body: "USDT · $1,000.00" })
    expect(notificationPhrase("Unknown thing is confirmed on chain.")).toBeNull()
  })

  test("the push reads the wallet's saved language", async () => {
    const t = convexTest(schema, modules)
    const id = await t.run(async (ctx) => {
      await ctx.db.insert("pushSubscriptions", { wallet: WALLET, endpoint: "https://push.example/1", p256dh: "k", auth: "a", createdAt: 1 })
      return ctx.db.insert("notifications", { wallet: WALLET, category: "earn", kind: "tx", title: "Transaction confirmed", body: "Deposit: confirmed on chain.", href: "/activity/0x1", dedupeKey: "k", createdAt: 1 })
    })
    await t.withIdentity({ subject: WALLET }).mutation(api.wallet.profiles.savePreferences, { preferences: { language: "JA" } })
    const found = await t.query(internal.wallet.push.target, { notificationId: id })
    expect(found?.language).toBe("JA")
    const payload = JSON.parse(pushPayload(found!.notification, found!.language))
    expect(payload).toMatchObject({
      title: NOTIFICATION_TRANSLATIONS["Transaction confirmed"]!.JA,
      body: NOTIFICATION_TRANSLATIONS["{action}: confirmed on chain."]!.JA!.replace("{action}", NOTIFICATION_TRANSLATIONS.Deposit!.JA!),
      category: "earn",
      href: "/activity/0x1",
      id,
    })
  })
})

describe("health alerts", () => {
  test("hysteresis: one alert per crossing, re-armed 0.1 above the threshold", () => {
    let s = nextHealthState({ healthNotified: false, riskNotified: false }, 1.4, 1.5)
    expect(s).toMatchObject({ notifyHealth: true, notifyRisk: false })
    s = nextHealthState(s, 1.55, 1.5)
    expect(s).toMatchObject({ healthNotified: true, notifyHealth: false })
    s = nextHealthState(s, 1.6, 1.5)
    expect(s.healthNotified).toBe(false)
    s = nextHealthState(s, 1.0, 1.5)
    expect(s).toMatchObject({ notifyHealth: true, notifyRisk: true })
  })

  test("the signed keeper report notifies the account's wallet once per crossing", async () => {
    process.env.KEEPER_HEALTH_SECRET = "k33per"
    const t = convexTest(schema, modules)
    await t.run((ctx) => ctx.db.insert("accounts", { chainId: 1, spoke: SPOKE, proxy: PROXY, wallet: WALLET, integrationId: 1, marketId: "1", blockNumber: "1" }))
    const post = async (block: number, hf: number | null, secret = "k33per") => {
      const body = JSON.stringify({ chainId: 1, block: String(block), accounts: hf === null ? [] : [{ spoke: SPOKE, proxy: PROXY, healthFactorWad: ((BigInt(Math.round(hf * 1000)) * WAD) / 1000n).toString() }] })
      const ts = String(Math.floor(Date.now() / 1000))
      return t.fetch("/keeper/v1/health", { method: "POST", body, headers: { "x-avana-timestamp": ts, "x-avana-signature": await hmacHex(secret, `${ts}.${body}`) } })
    }
    expect((await post(1, 1.4, "wrong")).status).toBe(401)
    expect((await post(1, 1.4)).status).toBe(200)
    await post(2, 1.3)
    await post(3, 1.55)
    expect((await notes(t)).map((r) => r.kind)).toEqual(["health"])
    await post(4, 1.02)
    expect((await notes(t)).map((r) => r.kind).sort()).toEqual(["health", "liquidation-risk"])
    // Left out of a report: at 2 or more, so both re-arm.
    await post(5, null)
    expect(await t.run((ctx) => ctx.db.query("healthWatch").collect())).toHaveLength(0)
    await post(6, 1.4)
    expect((await notes(t)).filter((r) => r.kind === "health")).toHaveLength(2)
  })
})

describe("rate changes", () => {
  test("a move of 1 point or 20% notifies holders with rate alerts on, once per 6 hours", async () => {
    expect(rateMoved(5, 5.9)).toBe(false)
    expect(rateMoved(5, 6)).toBe(true)
    expect(rateMoved(2, 2.5)).toBe(true)
    const t = convexTest(schema, modules)
    const lend = fixtureHubAsset.lendReserves[0]!
    const assetId = await t.run(async (ctx) => {
      await ctx.db.insert("shareBalances", { chainId: 1, spoke: lend.spoke, reserveId: lend.reserveId, side: "supply", user: WALLET, holder: WALLET, shares: "100", lastActivityAt: 1, blockNumber: "1" })
      await ctx.db.insert("shareBalances", { chainId: 1, spoke: lend.spoke, reserveId: lend.reserveId, side: "supply", user: OTHER, holder: OTHER, shares: "100", lastActivityAt: 1, blockNumber: "1" })
      await ctx.db.insert("walletProfiles", { wallet: WALLET, preferences: { alerts: { ...DEFAULT_ALERTS, rateChanges: true } }, createdAt: 1, updatedAt: 1 })
      return ctx.db.insert("hubAssets", { ...fixtureHubAsset, slug: "ethereum-usdc", updatedAt: 0, lendReserves: [...fixtureHubAsset.lendReserves] })
    })
    await t.mutation(internal.alerts.scanRates, {})
    expect(await notes(t)).toHaveLength(0)
    await t.run((ctx) => ctx.db.patch(assetId, { supplyRateRay: (30n * 10n ** 24n).toString() }))
    vi.useFakeTimers()
    // The moved side's holders are paged through; the page writes only for the wallet with rate alerts on.
    expect(await t.mutation(internal.alerts.scanRates, {})).toMatchObject({ moved: 1, scheduled: 1 })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    vi.useRealTimers()
    const [row] = await notes(t)
    expect(row).toMatchObject({ category: "earn", kind: "rate-change", body: "Asset supply rate rose from 1.62% to 3.00%." })
    expect(await notes(t, OTHER)).toHaveLength(0)
    await t.run((ctx) => ctx.db.patch(assetId, { supplyRateRay: (60n * 10n ** 24n).toString() }))
    expect(await t.mutation(internal.alerts.scanRates, {})).toMatchObject({ moved: 0 })
  })
})

describe("notification retention", () => {
  test("the daily prune deletes notifications older than 90 days and keeps newer ones", async () => {
    const t = convexTest(schema, modules)
    const now = Date.now()
    await t.run(async (ctx) => {
      for (const [key, at] of [["old", now - 91 * 86_400_000], ["new", now - 89 * 86_400_000]] as const) {
        await ctx.db.insert("notifications", { wallet: WALLET, category: "earn", kind: "tx", title: key, body: key, dedupeKey: key, createdAt: at })
      }
    })
    expect(await t.mutation(internal.wallet.notifications.prune, {})).toEqual({ deleted: 1 })
    expect((await notes(t)).map((r) => r.title)).toEqual(["new"])
  })
})

describe("rewards ready", () => {
  test("notifies once when points can be redeemed, and again only once a full discount has ended", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      await noteFirstSeen(ctx, WALLET, Date.now() - 1000, "onchain")
      await awardPoints(ctx, { wallet: WALLET, kind: "quest", key: "quest:a", points: 600, at: 1 })
      await awardPoints(ctx, { wallet: WALLET, kind: "quest", key: "quest:b", points: 600, at: 2 })
      await awardPoints(ctx, { wallet: WALLET, kind: "quest", key: "quest:c", points: 100, at: 3 })
    })
    expect((await notes(t)).map((r) => [r.kind, r.category])).toEqual([["rewards-ready", "rewards"]])
    await t.withIdentity({ subject: WALLET }).mutation(api.wallet.redemptions.redeem, { wallet: WALLET, steps: 10 })
    // The 2 bps cap is full, so more points cannot be redeemed yet and nothing is announced.
    await t.run((ctx) => awardPoints(ctx, { wallet: WALLET, kind: "quest", key: "quest:d", points: 800, at: 4 }))
    expect((await notes(t)).filter((r) => r.kind === "rewards-ready")).toHaveLength(1)
    await t.run((ctx) => checkRewardsReady(ctx, WALLET, Date.now() + 31 * 86_400_000))
    expect((await notes(t)).filter((r) => r.kind === "rewards-ready")).toHaveLength(2)
  })
})

describe("referral leaderboard and rewards history", () => {
  test("ranks owners by active then invited, and gives `me` only to the session wallet", async () => {
    const t = convexTest(schema, modules)
    const invitee = (n: number) => `0xdef${n.toString(16).padStart(37, "0")}`
    await t.run(async (ctx) => {
      const a = await codeOf(ctx, WALLET)
      const b = await codeOf(ctx, OTHER)
      for (const n of [1, 2]) await attribute(ctx, invitee(n), a, Date.now())
      for (const n of [3]) await attribute(ctx, invitee(n), b, Date.now())
      await activateReferral(ctx, invitee(3), { log: "AaveAdapter.Borrowed" }, 1_000)
    })
    const board = await t.withIdentity({ subject: WALLET }).query(api.wallet.referrals.leaderboard, { wallet: WALLET })
    expect(board.rows).toEqual([
      { rank: 1, owner: shortWallet(getAddress(OTHER)), invited: 1, active: 1 },
      { rank: 2, owner: shortWallet(getAddress(WALLET)), invited: 2, active: 0 },
    ])
    expect(board.me).toEqual({ rank: 2, invited: 2, active: 0 })
    expect((await t.query(api.wallet.referrals.leaderboard, { wallet: WALLET })).me).toBeNull()
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query("referralTotals").collect()) await ctx.db.delete(r._id)
    })
    await t.mutation(internal.wallet.referrals.backfillTotals, {})
    expect((await t.query(api.wallet.referrals.leaderboard, {})).rows).toHaveLength(2)
  })

  test("merges awards and redemptions newest first, a page at a time", async () => {
    const t = convexTest(schema, modules)
    await t.run(async (ctx) => {
      for (const [key, at] of [["quest:a", 10], ["fee:1:0xaa", 30], ["quest:b", 30]] as const) {
        await ctx.db.insert("rewardEvents", { wallet: WALLET, kind: key.startsWith("fee") ? "fee" : "quest", key, points: 5, at })
      }
      await ctx.db.insert("rewardRedemptions", { wallet: WALLET, points: 1000, bps: 2, startsAt: 20, endsAt: 99 })
    })
    const seen: unknown[] = []
    let cursor: string | null = null
    for (;;) {
      const page: { page: { kind: string; at: number }[]; isDone: boolean; continueCursor: string } = await t.withIdentity({ subject: WALLET }).query(api.wallet.rewards.history, { wallet: WALLET, paginationOpts: { numItems: 1, cursor } })
      seen.push(...page.page.map((r) => [r.kind, r.at]))
      if (page.isDone) break
      cursor = page.continueCursor
    }
    expect(seen).toHaveLength(4)
    expect(seen.map((r) => (r as [string, number])[1])).toEqual([30, 30, 20, 10])
    expect(seen).toContainEqual(["redemption", 20])
  })
})

describe("Ask AI turn choices", () => {
  test("fast and thorough pin the tier; Aave data off removes the Aave tools", () => {
    const route = routeAskAITurn("Explain Aave")
    expect(applyAskAITurnPreferences(route, { model: "fast" }).modelTier).toBe("fast")
    expect(applyAskAITurnPreferences(route, { model: "thorough" }).modelTier).toBe("reasoning")
    expect(applyAskAITurnPreferences(route, { model: "auto" }).modelTier).toBe(route.modelTier)
    const isAave = (tool: string) => (AAVE_MODEL_TOOLS as readonly string[]).includes(tool)
    expect(route.tools.some(isAave)).toBe(true)
    const off = applyAskAITurnPreferences(route, { aaveData: false })
    expect(off.tools.some(isAave)).toBe(false)
  })
})
