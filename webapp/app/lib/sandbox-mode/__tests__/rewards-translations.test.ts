/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeAll, describe, expect, it } from "vitest"
import seed from "@sandbox/app/lib/sandbox-data/engine-seed.json"
import { bootEngine } from "@sandbox/app/lib/sandbox-engine/runtime/boot"
import type { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import {
  SANDBOX_MUTATION_TRANSLATIONS,
  SANDBOX_NOOP_MUTATIONS,
  SANDBOX_TRANSLATIONS,
  type SandboxReadContext,
  type SandboxWriteContext,
} from "../translations"

/**
 * The Rewards page's reads and writes in Sandbox, answered by a booted Sandbox engine: the starter wallet opens with
 * points, quests, referrals, a leaderboard rank and a history, and redeeming and recording quests are simulated actions.
 * The cases run in order on one engine, as a visitor's actions would.
 */

let engine: SandboxEngine
let reads: SandboxReadContext
let writes: SandboxWriteContext
const wallet = SANDBOX_WALLET

beforeAll(async () => {
  engine = await bootEngine({ seed: seed as never, wallet: SANDBOX_WALLET })
  reads = { hasEngine: true, read: (path, args = {}) => engine.runQuery(path, args) }
  writes = { read: reads.read, write: (path, args = {}) => engine.runMutation(path, args) }
}, 60_000)

const query = (path: string, args: Record<string, unknown>) => SANDBOX_TRANSLATIONS[path]!(args, reads) as Promise<any>
const mutate = (path: string, args: Record<string, unknown>) =>
  SANDBOX_MUTATION_TRANSLATIONS[path]!(args, writes) as Promise<any>
const history = (numItems: number, cursor: string | null = null) =>
  query("wallet/rewards:history", { wallet, paginationOpts: { numItems, cursor, id: 1 } })

describe("Rewards in a new Sandbox session", () => {
  it("opens with enough points to redeem, from the wallet's history and its referrals", async () => {
    const summary = await query("wallet/rewards:summary", { wallet })
    expect(summary.availablePoints).toBeGreaterThanOrEqual(summary.redemption.pointsPerStep)
    expect(summary.earnedPoints).toBe(summary.questPoints + summary.feePoints + summary.tenurePoints)
    expect(summary.feePoints).toBeGreaterThan(0)
    expect(summary.historyChecked).toBe(true)
    expect(summary.completedQuests).toEqual(
      expect.arrayContaining([
        "connect-wallet",
        "first-lend-deposit",
        "supply-500-lend",
        "pledge-uniswap-v3-position",
        "invite-first-wallet",
        "bring-3-active-users",
        // The starter wallet's loops borrow, and a loop counts as a first loan (23 Dec).
        "first-borrow",
      ]),
    )
    // Left for the visitor to do: the primer, the pins, the invite link and a repay.
    for (const quest of ["review-risk-basics", "favorite-market", "favorite-lend-market", "share-referral-link", "first-repay"]) {
      expect(summary.completedQuests).not.toContain(quest)
    }
  })

  it("lists every point award newest first, in pages", async () => {
    const all = await history(100)
    const summary = await query("wallet/rewards:summary", { wallet })
    expect(all.isDone).toBe(true)
    expect(all.page.every((row: any) => row.kind === "quest" || row.kind === "fee")).toBe(true)
    expect(all.page.reduce((sum: number, row: any) => sum + row.points, 0)).toBe(summary.questPoints + summary.feePoints)
    const times = all.page.map((row: any) => row.at)
    expect(times).toEqual([...times].sort((a, b) => b - a))
    // The starter history dates its last Loop after the session starts; the history never shows a future row.
    expect(Math.max(...times)).toBeLessThanOrEqual(Date.now())
    const first = await history(5)
    expect(first.page).toEqual(all.page.slice(0, 5))
    expect(first.isDone).toBe(false)
    expect((await history(5, first.continueCursor)).page).toEqual(all.page.slice(5, 10))
  })

  it("gives the wallet a referral code and five invited friends, three of them active", async () => {
    const referrals = await query("wallet/referrals:summary", { wallet })
    expect(referrals.code).toMatch(/^[2-9a-hjkmnp-z]{8}$/)
    expect(referrals).toMatchObject({ invited: 5, active: 3 })
    expect(referrals.invitees).toHaveLength(5)
    expect(referrals.invitees[0].joinedAt).toBeGreaterThan(referrals.invitees[4].joinedAt)
    expect(await mutate("wallet/referrals:myCode", { wallet })).toEqual({ code: referrals.code })
  })

  it("ranks the wallet on the leaderboard among seeded referrers", async () => {
    const board = await query("wallet/referrals:leaderboard", { wallet })
    expect(board.rows.length).toBeGreaterThan(5)
    expect(board.me).toMatchObject({ invited: 5, active: 3 })
    expect(board.rows).toContainEqual({ rank: board.me.rank, owner: wallet, invited: 5, active: 3 })
    expect((await query("wallet/referrals:leaderboard", {})).me).toBeNull()
  })
})

describe("Rewards actions in Sandbox", () => {
  it("records the Rewards page's quests once each, and only those", async () => {
    expect(SANDBOX_NOOP_MUTATIONS.has("wallet/clientQuests:record")).toBe(false)
    expect(await mutate("wallet/clientQuests:record", { wallet, questId: "review-risk-basics" })).toEqual({ awarded: true })
    expect(await mutate("wallet/clientQuests:record", { wallet, questId: "review-risk-basics" })).toEqual({ awarded: false })
    // Already complete from the wallet's history.
    expect(await mutate("wallet/clientQuests:record", { wallet, questId: "connect-wallet" })).toEqual({ awarded: false })
    await expect(mutate("wallet/clientQuests:record", { wallet, questId: "first-borrow" })).rejects.toThrow(/INVALID_QUEST/)
    expect(await mutate("wallet/pinnedMarkets:pin", { wallet, scope: "lend", slug: "usdc" })).toEqual({ awarded: true })
    const summary = await query("wallet/rewards:summary", { wallet })
    expect(summary.completedQuests).toEqual(expect.arrayContaining(["review-risk-basics", "favorite-lend-market"]))
  })

  it("redeems points for the fee discount once, within the cap", async () => {
    const before = await query("wallet/rewards:summary", { wallet })
    const redeemed = await mutate("wallet/redemptions:redeem", { wallet, steps: 10 })
    expect(redeemed).toMatchObject({ points: 1000, bps: 2 })
    const after = await query("wallet/rewards:summary", { wallet })
    expect(after.availablePoints).toBe(before.availablePoints - 1000)
    expect(after.activeRedemptions).toEqual([{ bps: 2, endsAt: redeemed.endsAt }])
    await expect(mutate("wallet/redemptions:redeem", { wallet, steps: 1 })).rejects.toThrow(
      /INSUFFICIENT_POINTS|REDEMPTION_CAP/,
    )
    const rows = (await history(100)).page
    expect(rows.find((row: any) => row.kind === "redemption")).toMatchObject({ points: 1000, bps: 2, endsAt: redeemed.endsAt })
  })

  it("lowers the fee rate by the redeemed discount once the wallet has a first visit", async () => {
    expect(await query("wallet/membership:get", { wallet })).toBeNull()
    const firstLoginAt = Date.now() - 60_000
    await engine.runMutation("sandbox/rewards:saveState", {
      wallet,
      stateJson: JSON.stringify({ events: [], claims: [], firstLoginAt }),
    })
    expect(await query("wallet/membership:get", { wallet })).toEqual({ sinceMs: firstLoginAt, discountBps: 2 })
  })

  it("answers zero on the server, where there is no engine", async () => {
    const server = { hasEngine: false, read: async () => null }
    expect(await SANDBOX_TRANSLATIONS["wallet/rewards:summary"]!({ wallet }, server)).toMatchObject({
      earnedPoints: 0,
      availablePoints: 0,
    })
    expect(await SANDBOX_TRANSLATIONS["wallet/rewards:history"]!({ wallet }, server)).toEqual({
      page: [],
      isDone: true,
      continueCursor: "",
    })
  })
})
