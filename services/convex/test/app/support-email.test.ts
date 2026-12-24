// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Team emails: a stored support request schedules one email (only when email is set up), the email action sends it
// through Resend or skips cleanly without its settings, and the weekly report adds up one week against the week before
// from rows the app already stores.

import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { MAX_SIGNED_IN_REQUESTS_PER_HOUR } from "../../convex/support"
import { formatWeeklyReport, versus, WEEK_MS } from "../../convex/weeklyReport"

const modules = import.meta.glob("../../convex/**/*.*s")
function harness() {
  const t = convexTest(schema, modules)
  registerRateLimiter(t)
  return t
}
type Harness = ReturnType<typeof harness>
const WALLET = "0xabc0000000000000000000000000000000000001"
const DAY_MS = 24 * 60 * 60 * 1000

const ENV = ["RESEND_API_KEY", "SUPPORT_NOTIFY_EMAIL", "SUPPORT_EMAIL_FROM"] as const
const saved: Record<string, string | undefined> = {}

function configureEmail() {
  process.env.RESEND_API_KEY = "test-key"
  process.env.SUPPORT_NOTIFY_EMAIL = "team@example.test"
}

function stubFetch() {
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: "email_1" }) }) as unknown as Response)
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  for (const k of ENV) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  for (const k of ENV) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const request = {
  category: "account",
  categoryLabel: "Account",
  topic: "login",
  topicLabel: "Login",
  message: "I cannot sign in with my wallet at all today.",
}

async function pendingEmails(t: Harness) {
  return await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter(
      (f) => f.name.endsWith(":notifySupportRequest") && f.state.kind === "pending",
    ),
  )
}

describe("support request email", () => {
  test("a stored request schedules exactly one email with the stored fields", async () => {
    vi.useFakeTimers()
    stubFetch()
    configureEmail()
    const t = harness()
    await t.withIdentity({ subject: WALLET }).mutation(api.support.submitSupportRequest, request)

    const pending = await pendingEmails(t)
    expect(pending).toHaveLength(1)
    expect(pending[0]!.args[0]).toMatchObject({ wallet: WALLET, topicLabel: "Login", message: request.message })
    expect(await t.query(internal.support.listRecentSupportRequests, {})).toHaveLength(1)
  })

  test("past the signed-in wallets' shared cap, one email an hour tells the team and the rest are only stored", async () => {
    vi.useFakeTimers()
    stubFetch()
    configureEmail()
    const t = harness()
    const sender = (n: number) => t.withIdentity({ subject: `0x${n.toString(16).padStart(40, "0")}` })
    for (let i = 1; i <= MAX_SIGNED_IN_REQUESTS_PER_HOUR + 3; i++) await sender(i).mutation(api.support.submitSupportRequest, request)

    const pending = await pendingEmails(t)
    expect(pending).toHaveLength(MAX_SIGNED_IN_REQUESTS_PER_HOUR + 1)
    expect(pending.filter((job) => /stored without an email/.test((job.args[0] as { message: string }).message))).toHaveLength(1)
    expect(await t.run(async (ctx) => (await ctx.db.query("supportRequests").collect()).length)).toBe(MAX_SIGNED_IN_REQUESTS_PER_HOUR + 3)
  })

  test("without the email settings the request is stored and no action is scheduled", async () => {
    vi.useFakeTimers()
    const t = harness()
    await t.mutation(api.support.submitSupportRequest, request)

    expect(await pendingEmails(t)).toHaveLength(0)
    expect(await t.query(internal.support.listRecentSupportRequests, {})).toHaveLength(1)
  })

  test("the email action posts one plain-text email to Resend", async () => {
    const fetchMock = stubFetch()
    configureEmail()
    const t = harness()
    const result = await t.action(internal.support.notifySupportRequest, { ...request, wallet: WALLET, createdAt: Date.now() })

    expect(result).toEqual({ sent: true, id: "email_1" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.resend.com/emails")
    const body = JSON.parse(String(init.body))
    expect(body.to).toEqual(["team@example.test"])
    expect(body.subject).toBe("Avana support: Login")
    expect(body.text).toContain(request.message)
    expect(body.text).toContain(WALLET)
    expect(body).not.toHaveProperty("html")
  })

  test("the email action skips cleanly without its settings, never calling Resend", async () => {
    const fetchMock = stubFetch()
    process.env.SUPPORT_NOTIFY_EMAIL = "team@example.test" // the key alone is missing
    const t = harness()
    const result = await t.action(internal.support.notifySupportRequest, { ...request, createdAt: Date.now() })

    expect(result).toEqual({ sent: false, reason: "not_configured" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test("a failed send is reported, not thrown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 422, json: async () => ({}) }) as unknown as Response))
    configureEmail()
    const t = harness()
    const result = await t.action(internal.support.notifySupportRequest, { ...request, createdAt: Date.now() })
    expect(result).toEqual({ sent: false, reason: "http_422" })
  })
})

const A = "0x00000000000000000000000000000000000000a1"
const B = "0x00000000000000000000000000000000000000b2"
const D = "0x00000000000000000000000000000000000000d4"
const E = "0x00000000000000000000000000000000000000e5"
const tx = (n: number) => `0x${n.toString(16).padStart(64, "0")}`

async function seedWeek(t: Harness, now: number) {
  await t.run(async (ctx) => {
    // Two wallets first seen this week; a third whose membership is new but whose first sign is imported history.
    await ctx.db.insert("memberships", { wallet: A, firstSeenAt: now - 60 * 60_000, source: "intent", updatedAt: now })
    await ctx.db.insert("memberships", { wallet: B, firstSeenAt: now - 2 * 60 * 60_000, source: "profile", updatedAt: now })
    await ctx.db.insert("memberships", { wallet: E, firstSeenAt: now - 60 * DAY_MS, source: "onchain", updatedAt: now })

    const activity = (wallet: string, hash: string, kind: string, at: number, amountUsd: number, page?: { scope: "lend" | "pool"; slug: string }) =>
      ctx.db.insert("walletActivity", {
        wallet,
        chainId: 11155111,
        key: `${hash}:${kind}`,
        txHash: hash,
        at,
        kind,
        amountLabel: "x",
        amountUsd,
        walletLabel: "w",
        txHashShort: "0x…",
        page,
      })
    // This week: two transactions, three actions; A's tx is a deposit plus a pledge.
    await activity(A, tx(1), "deposit", now - DAY_MS, 100, { scope: "pool", slug: "weth-usdc" })
    await activity(A, tx(1), "pledge", now - DAY_MS, 50, { scope: "pool", slug: "weth-usdc" })
    await activity(B, tx(2), "deposit", now - 2 * DAY_MS, -25, { scope: "lend", slug: "usdc" })
    // Last week: one transaction.
    await activity(A, tx(9), "borrow", now - 10 * DAY_MS, 40)

    const intent = (wallet: string, hash: string, kind: string, status: "confirmed" | "failed", page?: { scope: "pool"; slug: string }) =>
      ctx.db.insert("intents", { wallet, chainId: 11155111, txHash: hash, kind, status, submittedAt: now, open: false, checkedAt: now, updatedAt: now, page })
    await intent(B, tx(2), "deposit", "confirmed") // already in the on-chain feed: counted once
    await intent(D, tx(3), "borrow", "failed", { scope: "pool", slug: "weth-usdc" })

    for (const [i, wallet] of [A, A, E].entries()) {
      await ctx.db.insert("siweSessions", { sessionId: `s${i}`, wallet, issuedAt: now, expiresAt: now + DAY_MS })
    }
    for (const [i, owner] of ["x", "x", "y"].entries()) {
      await ctx.db.insert("askAITelemetry", { ownerSubject: owner, threadId: "t", promptMessageId: `m${i}`, status: "complete", durationMs: 10, tools: [], createdAt: now - DAY_MS })
    }
    await ctx.db.insert("supportRequests", { category: "a", topic: "b", message: "this week please", status: "new", createdAt: now - DAY_MS })
    await ctx.db.insert("supportRequests", { category: "a", topic: "b", message: "last week please", status: "new", createdAt: now - 9 * DAY_MS })
    await ctx.db.insert("faucetGrants", { chainId: 11155111, chain: "ethereum", wallet: D, status: "done", claimId: "c", claimedAt: now, lockedUntil: now })
  })
}

describe("weekly report", () => {
  test("adds up one week from the stored rows, and the week before on its own", async () => {
    const t = harness()
    const now = Date.now()
    await seedWeek(t, now)
    const end = now + 1_000
    const start = end - WEEK_MS

    const cur = await t.query(internal.weeklyReport.windowStats, { start, end })
    expect(cur).toMatchObject({
      capped: [],
      newWallets: 2,
      activeWallets: 4, // A, B, D, E
      signIns: 3,
      signInWallets: 2,
      onchainActions: 3,
      onchainTxs: 2,
      volumeUsd: 175,
      appTxs: 2,
      appTxsConfirmed: 1,
      appTxsFailed: 1,
      askAIAnswers: 3,
      askAIAskers: 2,
      supportRequests: 1,
      faucetClaims: 1,
    })
    expect(cur.topActions).toEqual([
      { key: "deposit", count: 2 },
      { key: "borrow", count: 1 },
      { key: "pledge", count: 1 },
    ])
    expect(cur.topMarkets).toEqual([
      { key: "weth-usdc", count: 3 },
      { key: "usdc", count: 1 },
    ])
    expect(cur.topWallets[0]).toEqual({ key: A, count: 2 })

    const prev = await t.query(internal.weeklyReport.windowStats, { start: start - WEEK_MS, end: start })
    expect(prev).toMatchObject({ onchainTxs: 1, onchainActions: 1, volumeUsd: 40, supportRequests: 1, newWallets: 0 })

    const { subject, text } = formatWeeklyReport(cur, prev)
    expect(subject).toBe("Avana weekly: 2 new wallets, 2 transactions")
    expect(text).toContain("New wallets: 2 (new; 0 last week)")
    expect(text).toContain("Transactions on chain: 2 (+100% vs 1)")
    expect(text).toContain("Support requests: 1 (same as last week)")
    expect(text).toContain("Not tracked")
  })

  test("the weekly action sends one email built from both weeks", async () => {
    const fetchMock = stubFetch()
    configureEmail()
    const t = harness()
    // Its own clock: the report's week ends when it runs, and a row stored in that same millisecond fell outside it.
    vi.useFakeTimers({ toFake: ["Date"] })
    await seedWeek(t, Date.now())
    vi.setSystemTime(Date.now() + 1_000)

    const result = await t.action(internal.weeklyReport.sendWeeklyReport, {})
    expect(result).toEqual({ sent: true, id: "email_1" })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.subject).toBe("Avana weekly: 2 new wallets, 2 transactions")
    expect(body.text).toContain("Most-used actions:")
  })

  test("without the email settings the weekly action reads nothing and sends nothing", async () => {
    const fetchMock = stubFetch()
    const t = harness()
    expect(await t.action(internal.weeklyReport.sendWeeklyReport, {})).toEqual({ sent: false, reason: "not_configured" })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test("growth reads plainly", () => {
    expect(versus(12, 8)).toBe("12 (+50% vs 8)")
    expect(versus(4, 8)).toBe("4 (-50% vs 8)")
    expect(versus(0, 0)).toBe("0 (0 last week too)")
  })
})
