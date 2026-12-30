// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// The per-wallet model: the stored wallet form, the one-call account overview (only the caller's rows), the
// preferences echo time, and moving a guest's Ask AI history to the wallet that signs in.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, describe, expect, onTestFinished, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { hmacHex } from "../../convex/lib/keeperHealth"
import { normalizeWallet, tryNormalizeWallet } from "../../convex/lib/wallet"

const modules = import.meta.glob("../../convex/**/*.*s")
const A = "0x00000000000000000000000000000000000000a1"
const B = "0x00000000000000000000000000000000000000b2"
const SPOKE = "0x0000000000000000000000000000000000000500"
const SECRET = "claim-secret-for-tests"

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("normalizeWallet", () => {
  test("lower-cases a 20-byte hex address and rejects anything else with a coded error", () => {
    expect(normalizeWallet("  0xABCDEF0000000000000000000000000000000001 ")).toBe("0xabcdef0000000000000000000000000000000001")
    for (const bad of ["", "0xabc", "abcdef0000000000000000000000000000000001", "0xZZ00000000000000000000000000000000000001", 42, null, "ask-guest:1"]) {
      expect(() => normalizeWallet(bad)).toThrow(expect.objectContaining({ data: expect.objectContaining({ code: "INVALID_WALLET" }) }))
      expect(tryNormalizeWallet(bad)).toBeNull()
    }
  })
})

describe("preferences echo time", () => {
  test("keeps the largest clientUpdatedAt, merges fields and bounds the last Ask AI thread", async () => {
    const t = harness()
    const asA = t.withIdentity({ subject: A })
    expect(await asA.mutation(api.wallet.profiles.savePreferences, { preferences: { theme: "dark" }, clientUpdatedAt: 2_000 })).toEqual({ status: "created", preferencesUpdatedAt: 2_000 })
    // A stale save still merges its fields but does not move the time back.
    expect(await asA.mutation(api.wallet.profiles.savePreferences, { preferences: { askAiLastThreadId: " thread-1 " }, clientUpdatedAt: 1_000 })).toEqual({ status: "updated", preferencesUpdatedAt: 2_000 })
    await asA.mutation(api.wallet.profiles.savePreferences, { preferences: { currency: "EUR" } })
    let profile = await asA.query(api.wallet.profiles.getMine, {})
    expect(profile).toMatchObject({ preferencesUpdatedAt: 2_000, preferences: { theme: "dark", currency: "EUR", askAiLastThreadId: "thread-1" } })

    await asA.mutation(api.wallet.profiles.savePreferences, { preferences: { askAiLastThreadId: "x".repeat(101) }, clientUpdatedAt: 3_000 })
    profile = await asA.query(api.wallet.profiles.getMine, {})
    // An over-long id is dropped, so the save changes nothing and writes nothing: the time stays.
    expect(profile).toMatchObject({ preferencesUpdatedAt: 2_000, preferences: { askAiLastThreadId: "thread-1" } })
    // An empty id clears the last thread.
    await asA.mutation(api.wallet.profiles.savePreferences, { preferences: { askAiLastThreadId: "" } })
    profile = await asA.query(api.wallet.profiles.getMine, {})
    expect(profile?.preferences).not.toHaveProperty("askAiLastThreadId")
  })
})

describe("wallet.account.overview", () => {
  test("returns only the caller's rows and refuses another wallet", async () => {
    const t = harness()
    await t.run(async (ctx) => {
      for (const [wallet, proxy, n] of [[A, "0x00000000000000000000000000000000000000c1", 1], [B, "0x00000000000000000000000000000000000000c2", 2]] as const) {
        await ctx.db.insert("accounts", { chainId: 1, spoke: SPOKE, proxy, wallet, integrationId: 3, marketId: String(n), blockNumber: "1" })
        await ctx.db.insert("positions", { chainId: 1, spoke: SPOKE, proxy, wallet, integrationId: 3, marketId: String(n), collateralUnits: "1", collateralUsd8: String(n * 100), debtUsd8: "0", blockNumber: "1", updatedAt: 1 })
        await ctx.db.insert("accountDebtEvents", { chainId: 1, spoke: SPOKE, proxy, wallet, kind: "borrow", reserveId: "1", amount: String(n), blockNumber: "2", logIndex: 0, txHash: `0x${n}`, at: 10 })
        await ctx.db.insert("loopExecutions", {
          chainId: 1, positionKey: `0x${n}`, kind: "loop", wallet, liquidityDelta: "1", borrowed: "1", repaid: "0", swappedIn: "0", swappedOut: "0",
          refundedDebtToken: "0", refundedOtherToken: "0", finalDebt: "1", healthFactorWad: null, blockNumber: "3", logIndex: 0, txHash: `0x${n}`, at: 20,
        })
        await ctx.db.insert("intents", { wallet, chainId: 1, txHash: `0x${n}`, kind: "borrow", status: "pending", submittedAt: 500, open: true, checkedAt: 500, updatedAt: 500 })
        await ctx.db.insert("notifications", { wallet, category: "borrow", kind: "k", title: `t${n}`, body: "b", dedupeKey: `d${n}`, createdAt: 7 })
        await ctx.db.insert("pinnedMarkets", { wallet, scope: "pool", slug: `slug-${n}`, pinnedAt: 8 })
        await ctx.db.insert("supportRequests", { wallet, category: "c", topic: "t", message: `help ${n}`, status: "new", createdAt: 9 })
        await ctx.db.insert("askAIThreads", { threadId: `thread-${n}`, ownerSubject: wallet, title: `Chat ${n}`, status: "active", createdAt: 1, updatedAt: 2 })
        await ctx.db.insert("referralCodes", { wallet, code: `CODE${n}` })
        await ctx.db.insert("referralTotals", { owner: wallet, invited: n, active: n - 1, updatedAt: 1 })
        await ctx.db.insert("memberships", { wallet, firstSeenAt: 100 * n, source: "onchain", updatedAt: 1 })
      }
      await ctx.db.insert("askAIThreads", { threadId: "thread-archived", ownerSubject: A, title: "Old", status: "archived", createdAt: 1, updatedAt: 1 })
    })
    const asA = t.withIdentity({ subject: A })
    await asA.mutation(api.wallet.profiles.savePreferences, { preferences: { theme: "light" }, clientUpdatedAt: 50 })

    const view = await asA.query(api.wallet.account.overview, { wallet: A.toUpperCase().replace("0X", "0x") })
    expect(view.wallet).toBe(A)
    expect(view.profile).toMatchObject({ preferences: { theme: "light" }, preferencesUpdatedAt: 50 })
    expect(view.membership).toEqual({ firstSeenAt: 100, source: "onchain" })
    expect(view.positions).toEqual([expect.objectContaining({ marketId: "1", collateralUsd8: "100" })])
    expect(view.intents.map((i) => i.txHash)).toEqual(["0x1"])
    expect(view.debtEvents.map((e) => e.amount)).toEqual(["1"])
    expect(view.loopExecutions.map((e) => e.positionKey)).toEqual(["0x1"])
    expect(view.notifications).toMatchObject({ latest: [{ title: "t1", read: false }], unreadCount: 1 })
    expect(view.referrals).toEqual({ code: "CODE1", invited: 1, active: 0 })
    expect(view.pinnedMarkets.map((p) => p.slug)).toEqual(["slug-1"])
    expect(view.askAIThreads.map((x) => x.threadId)).toEqual(["thread-1"])
    expect(view.supportRequests.map((s) => s.message)).toEqual(["help 1"])
    expect(view.rewards).toMatchObject({ questPoints: 0, activeRedemptions: [] })

    await expect(asA.query(api.wallet.account.overview, { wallet: B })).rejects.toThrow(/WALLET_MISMATCH/)
    await expect(t.query(api.wallet.account.overview, { wallet: A })).rejects.toThrow(/UNAUTHENTICATED/)
  })
})

describe("askAI.claimGuestThreads", () => {
  const GUEST = "ask-guest:2f6a9c1e-guest"

  async function guestHistory(t: ReturnType<typeof harness>) {
    const guest = t.withIdentity({ subject: GUEST })
    const thread = await guest.mutation(api.askAI.create, {})
    await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "What is a Loop?", clientRequestId: "guest-req-1" })
    return thread.threadId
  }

  test("moves a guest's threads and turns to the signed-in wallet with a valid proof, once", async () => {
    vi.stubEnv("ASK_AI_CLAIM_SECRET", SECRET)
    const t = harness()
    const threadId = await guestHistory(t)
    const expiresAt = Date.now() + 5 * 60 * 1000
    const proof = await hmacHex(SECRET, `${GUEST}.${A}.${expiresAt}`)
    const asA = t.withIdentity({ subject: A })

    // The thread and its turn always move; a usage row moves too when the queued turn has already settled.
    const claimed = await asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof })
    expect(claimed.done).toBe(true)
    expect(claimed.moved).toBeGreaterThanOrEqual(2)
    await t.run(async (ctx) => {
      const thread = await ctx.db.query("askAIThreads").withIndex("by_thread", (q) => q.eq("threadId", threadId)).unique()
      expect(thread?.ownerSubject).toBe(A)
      const turns = await ctx.db.query("askAITurns").withIndex("by_wallet", (q) => q.eq("wallet", A)).collect()
      expect(turns).toEqual([expect.objectContaining({ ownerSubject: A, threadId })])
    })
    const view = await asA.query(api.wallet.account.overview, { wallet: A })
    expect(view.askAIThreads.map((x) => x.threadId)).toEqual([threadId])
    // The guest no longer reaches the thread; a repeat claim moves nothing.
    await expect(t.withIdentity({ subject: GUEST }).query(api.askAI.turnQueue, { threadId })).rejects.toThrow("Thread not found")
    expect(await asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof })).toEqual({ moved: 0, done: true })
  })

  test("a guest's messages today count toward the wallet's day once it connects, and a repeat claim counts none twice", async () => {
    vi.stubEnv("ASK_AI_CLAIM_SECRET", SECRET)
    // The answers are held: each queued turn would run on a timer, fail with no model here and refund its message,
    // so how many were still counted at the claim depended on the machine's speed (a flaky full run).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const t = harness()
    const guest = t.withIdentity({ subject: GUEST })
    const thread = await guest.mutation(api.askAI.create, {})
    for (const [index, prompt] of ["What is a Loop?", "What is Earn?", "What is Umbrella?"].entries())
      await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt, clientRequestId: `guest-count-${index}` })
    expect((await guest.query(api.askAI.quota, {})).used).toBe(3)
    const asA = t.withIdentity({ subject: A })
    expect((await asA.query(api.askAI.quota, {})).used).toBe(0)

    const expiresAt = Date.now() + 5 * 60 * 1000
    const proof = await hmacHex(SECRET, `${GUEST}.${A}.${expiresAt}`)
    await asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof })
    expect((await asA.query(api.askAI.quota, {})).used).toBe(3)
    // Claimed again (each sign-in signs a new proof): nothing is counted twice.
    await asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof })
    expect((await asA.query(api.askAI.quota, {})).used).toBe(3)
  })

  test("the sign-in route counts a guest's messages on the wallet's day, with no claim from the page, and never twice", async () => {
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", "sign-in-secret")
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const t = harness()
    const guest = t.withIdentity({ subject: GUEST })
    const thread = await guest.mutation(api.askAI.create, {})
    for (const [index, prompt] of ["What is a Loop?", "What is Earn?"].entries())
      await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt, clientRequestId: `guest-sign-in-${index}` })
    const asA = t.withIdentity({ subject: A })
    expect(await t.mutation(api.askAI.carryGuestMessagesAtSignIn, { secret: "sign-in-secret", guestSubject: GUEST, wallet: A.toUpperCase().replace("0X", "0x") })).toEqual({ carried: 2 })
    expect((await asA.query(api.askAI.quota, {})).used).toBe(2)
    expect(await t.mutation(api.askAI.carryGuestMessagesAtSignIn, { secret: "sign-in-secret", guestSubject: GUEST, wallet: A })).toEqual({ carried: 0 })
    // A claim from the page after it counts none of them again.
    vi.stubEnv("ASK_AI_CLAIM_SECRET", SECRET)
    const expiresAt = Date.now() + 5 * 60 * 1000
    await asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof: await hmacHex(SECRET, `${GUEST}.${A}.${expiresAt}`) })
    expect((await asA.query(api.askAI.quota, {})).used).toBe(2)
    await expect(t.mutation(api.askAI.carryGuestMessagesAtSignIn, { secret: "wrong", guestSubject: GUEST, wallet: A })).rejects.toThrow(/UNAUTHORIZED/)
    await expect(t.mutation(api.askAI.carryGuestMessagesAtSignIn, { secret: "sign-in-secret", guestSubject: B, wallet: A })).rejects.toThrow(/ASK_AI_CLAIM_INVALID/)
  })

  test("rejects a bad proof, an expired or far-future proof, a non-guest subject, a guest caller and a missing secret", async () => {
    const t = harness()
    const threadId = await guestHistory(t)
    const asA = t.withIdentity({ subject: A })
    const expiresAt = Date.now() + 5 * 60 * 1000
    const sign = (subject: string, wallet: string, at: number) => hmacHex(SECRET, `${subject}.${wallet}.${at}`)

    await expect(asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, A, expiresAt) })).rejects.toThrow(/ASK_AI_CLAIM_UNAVAILABLE/)
    vi.stubEnv("ASK_AI_CLAIM_SECRET", SECRET)

    // Signed for another wallet, or over another expiry.
    await expect(asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, B, expiresAt) })).rejects.toThrow(/ASK_AI_CLAIM_INVALID/)
    await expect(asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, A, expiresAt + 1) })).rejects.toThrow(/ASK_AI_CLAIM_INVALID/)
    const past = Date.now() - 1
    await expect(asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt: past, proof: await sign(GUEST, A, past) })).rejects.toThrow(/ASK_AI_CLAIM_EXPIRED/)
    const far = Date.now() + 11 * 60 * 1000
    await expect(asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt: far, proof: await sign(GUEST, A, far) })).rejects.toThrow(/ASK_AI_CLAIM_EXPIRED/)
    await expect(asA.mutation(api.askAI.claimGuestThreads, { guestSubject: B, expiresAt, proof: await sign(B, A, expiresAt) })).rejects.toThrow(/ASK_AI_CLAIM_INVALID/)
    await expect(
      t.withIdentity({ subject: "ask-guest:other" }).mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, A, expiresAt) }),
    ).rejects.toThrow(/UNAUTHENTICATED/)

    await t.run(async (ctx) => {
      const thread = await ctx.db.query("askAIThreads").withIndex("by_thread", (q) => q.eq("threadId", threadId)).unique()
      expect(thread?.ownerSubject).toBe(GUEST)
    })
  })

  test("counts a guest's chats only with the same proof the move takes, and none once they are kept", async () => {
    const t = harness()
    const threadId = await guestHistory(t)
    const guest = t.withIdentity({ subject: GUEST })
    const archived = await guest.mutation(api.askAI.create, {})
    await guest.mutation(api.askAI.archive, { threadId: archived.threadId })
    const forgotten = await guest.mutation(api.askAI.create, {})
    await guest.mutation(api.askAI.forget, { threadId: forgotten.threadId })
    const asA = t.withIdentity({ subject: A })
    const expiresAt = Date.now() + 5 * 60 * 1000
    const sign = (subject: string, wallet: string, at: number) => hmacHex(SECRET, `${subject}.${wallet}.${at}`)

    await expect(asA.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, A, expiresAt) })).rejects.toThrow(/ASK_AI_CLAIM_UNAVAILABLE/)
    vi.stubEnv("ASK_AI_CLAIM_SECRET", SECRET)
    // Another wallet's proof, a forged one, an expired one, no wallet session: no count.
    await expect(asA.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, B, expiresAt) })).rejects.toThrow(/ASK_AI_CLAIM_INVALID/)
    await expect(asA.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof: "00".repeat(32) })).rejects.toThrow(/ASK_AI_CLAIM_INVALID/)
    const past = Date.now() - 1
    await expect(asA.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt: past, proof: await sign(GUEST, A, past) })).rejects.toThrow(/ASK_AI_CLAIM_EXPIRED/)
    await expect(t.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, A, expiresAt) })).rejects.toThrow(/UNAUTHENTICATED/)
    await expect(
      t.withIdentity({ subject: "ask-guest:other" }).query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof: await sign(GUEST, A, expiresAt) }),
    ).rejects.toThrow(/UNAUTHENTICATED/)

    // The open and the archived chat count; a deleted one does not.
    const proof = await sign(GUEST, A, expiresAt)
    expect(await asA.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof })).toEqual({ count: 2 })
    // Counting moves nothing.
    await t.run(async (ctx) => {
      const thread = await ctx.db.query("askAIThreads").withIndex("by_thread", (q) => q.eq("threadId", threadId)).unique()
      expect(thread?.ownerSubject).toBe(GUEST)
    })
    await asA.mutation(api.askAI.claimGuestThreads, { guestSubject: GUEST, expiresAt, proof })
    expect(await asA.query(api.askAI.guestChatCount, { guestSubject: GUEST, expiresAt, proof })).toEqual({ count: 0 })
  })
})

describe("migrations/perWallet", () => {
  test("fills wallet from the account map and leaves filled rows alone", async () => {
    const t = harness()
    const proxy = "0x00000000000000000000000000000000000000c1"
    await t.run(async (ctx) => {
      await ctx.db.insert("accounts", { chainId: 1, spoke: SPOKE, proxy, wallet: A, integrationId: 3, marketId: "1", blockNumber: "1" })
      await ctx.db.insert("accountDebtEvents", { chainId: 1, spoke: SPOKE, proxy, kind: "borrow", blockNumber: "2", logIndex: 0, txHash: "0x1", at: 10 })
      await ctx.db.insert("accountDebtEvents", { chainId: 1, spoke: SPOKE, proxy: "0x00000000000000000000000000000000000000ff", kind: "repay", blockNumber: "2", logIndex: 1, txHash: "0x1", at: 11 })
    })
    expect(await t.mutation(internal.migrations.perWallet.accountDebtEvents, {})).toMatchObject({ updated: 1, isDone: true })
    expect(await t.mutation(internal.migrations.perWallet.accountDebtEvents, {})).toMatchObject({ updated: 0, isDone: true })
    await t.run(async (ctx) => {
      expect(await ctx.db.query("accountDebtEvents").withIndex("by_wallet_at", (q) => q.eq("wallet", A)).collect()).toHaveLength(1)
    })
  })
})
