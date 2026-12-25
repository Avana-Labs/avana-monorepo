// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Support Center requests: who a row is recorded under (the wallet from ctx.auth, or none), the input bounds, and the
// hourly caps, one per wallet and one shared by every sender without a wallet.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import {
  MAX_ANONYMOUS_REQUESTS_PER_HOUR,
  MAX_REQUESTS_PER_HOUR,
  MAX_SIGNED_IN_REQUESTS_PER_HOUR,
  MAX_VISITOR_REQUESTS_PER_HOUR,
} from "../../convex/support"

const modules = import.meta.glob("../../convex/**/*.*s")
const WALLET = "0xAbC0000000000000000000000000000000000001"
const HOUR_MS = 60 * 60 * 1000

function harness() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

function request(overrides: Record<string, unknown> = {}) {
  return {
    category: "account",
    categoryLabel: "Account",
    topic: "login",
    topicLabel: "Login",
    message: "I cannot sign in with my wallet at all today.",
    ...overrides,
  }
}

async function rows(t: ReturnType<typeof harness>) {
  return await t.query(internal.support.listRecentSupportRequests, {})
}

/** `count` requests sent now, by `sender`. */
async function send(sender: Pick<ReturnType<typeof harness>, "mutation">, count: number, body = request()) {
  for (let i = 0; i < count; i++) await sender.mutation(api.support.submitSupportRequest, body)
}

const walletOf = (n: number) => ({ subject: `0x${n.toString(16).padStart(40, "0")}` })

/** The hour of a cap stands still while a test fills it. */
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }))
afterEach(() => void vi.useRealTimers())

describe("submitSupportRequest: who the request is recorded under", () => {
  test("records a signed-in sender under the wallet from ctx.auth, in its stored form", async () => {
    const t = harness()
    const result = await t.withIdentity({ subject: WALLET }).mutation(api.support.submitSupportRequest, request())

    const [row] = await rows(t)
    expect(row).toMatchObject({
      _id: result.id,
      wallet: WALLET.toLowerCase(),
      category: "account",
      categoryLabel: "Account",
      topic: "login",
      topicLabel: "Login",
      message: "I cannot sign in with my wallet at all today.",
      status: "new",
    })
  })

  test("records a sender without a wallet (signed out or in the Sandbox) with no wallet", async () => {
    const t = harness()
    const draft = "Please add support for the WETH/USDC pool on Uniswap V3 (Ethereum)."
    await t.mutation(api.support.submitSupportRequest, request({ message: draft, userAgent: "Mozilla/5.0" }))

    const [row] = await rows(t)
    expect(row).toMatchObject({ message: draft, userAgent: "Mozilla/5.0", status: "new" })
    expect(row).not.toHaveProperty("wallet")
  })

  test("records an Ask AI guest with no wallet: a guest subject is not a wallet", async () => {
    const t = harness()
    await t.withIdentity({ subject: "ask-guest:2f6a9c1e-guest" }).mutation(api.support.submitSupportRequest, request())

    const [row] = await rows(t)
    expect(row).not.toHaveProperty("wallet")
  })

  test("takes no wallet from the client", async () => {
    const t = harness()
    await expect(
      t.mutation(api.support.submitSupportRequest, { ...request(), wallet: WALLET } as never),
    ).rejects.toThrow(/wallet/)
    expect(await rows(t)).toHaveLength(0)
  })
})

describe("submitSupportRequest: input bounds", () => {
  test("refuses a message under 10 characters and an empty category or topic, with coded errors", async () => {
    const t = harness()
    await expect(t.mutation(api.support.submitSupportRequest, request({ message: "  too short  " }))).rejects.toThrow(
      /INVALID_SUPPORT_REQUEST.*at least 10/,
    )
    await expect(t.mutation(api.support.submitSupportRequest, request({ category: "   " }))).rejects.toThrow(
      /INVALID_SUPPORT_REQUEST/,
    )
    await expect(t.mutation(api.support.submitSupportRequest, request({ topic: "" }))).rejects.toThrow(
      /INVALID_SUPPORT_REQUEST/,
    )
    expect(await rows(t)).toHaveLength(0)
  })

  test("trims and clamps every field to its bound", async () => {
    const t = harness()
    await t.mutation(
      api.support.submitSupportRequest,
      request({
        message: `  ${"m".repeat(6_000)}  `,
        category: ` ${"c".repeat(300)} `,
        categoryLabel: "l".repeat(300),
        topic: "t".repeat(300),
        topicLabel: "  Login  ",
        userEmail: "e".repeat(300),
        userAgent: "u".repeat(300),
      }),
    )

    const [row] = await rows(t)
    expect(row!.message).toBe("m".repeat(5_000))
    expect(row!.category).toBe("c".repeat(200))
    expect(row!.categoryLabel).toHaveLength(200)
    expect(row!.topic).toHaveLength(200)
    expect(row!.topicLabel).toBe("Login")
    expect(row!.userEmail).toHaveLength(200)
    expect(row!.userAgent).toHaveLength(200)
  })
})

describe("submitSupportRequest: hourly caps", () => {
  test("caps each wallet per hour; requests older than an hour do not count", async () => {
    const t = harness()
    const asUser = t.withIdentity({ subject: WALLET })
    await send(asUser, MAX_REQUESTS_PER_HOUR)
    vi.setSystemTime(Date.now() + HOUR_MS + 1_000)
    await send(asUser, MAX_REQUESTS_PER_HOUR - 1)

    await asUser.mutation(api.support.submitSupportRequest, request())
    await expect(asUser.mutation(api.support.submitSupportRequest, request())).rejects.toThrow(/RATE_LIMITED/)
    // Another wallet and senders without one have caps of their own.
    await t
      .withIdentity({ subject: "0x00000000000000000000000000000000000000b2" })
      .mutation(api.support.submitSupportRequest, request())
    await t.mutation(api.support.submitSupportRequest, request())
  })

  test("caps senders without a wallet together; a full shared cap leaves wallets free to send", async () => {
    const t = harness()
    await send(t, MAX_ANONYMOUS_REQUESTS_PER_HOUR)
    vi.setSystemTime(Date.now() + HOUR_MS + 1_000)
    await send(t, MAX_ANONYMOUS_REQUESTS_PER_HOUR - 1)

    await t.mutation(api.support.submitSupportRequest, request())
    await expect(t.mutation(api.support.submitSupportRequest, request())).rejects.toThrow(/RATE_LIMITED/)
    await expect(
      t.withIdentity({ subject: "ask-guest:2f6a9c1e-guest" }).mutation(api.support.submitSupportRequest, request()),
    ).rejects.toThrow(/RATE_LIMITED/)

    await t.withIdentity({ subject: WALLET }).mutation(api.support.submitSupportRequest, request())
    await t.run(async (ctx) => {
      const sent = await ctx.db
        .query("supportRequests")
        .withIndex("by_wallet", (q) => q.eq("wallet", WALLET.toLowerCase()))
        .collect()
      expect(sent).toHaveLength(1)
    })
  })
})

describe("submitSupportRequest: visitors without a wallet", () => {
  const SECRET = "support-test-secret"
  const from = (ip: string, secret = SECRET) => request({ visitor: { ip, secret } })
  afterEach(() => vi.unstubAllEnvs())

  test("one visitor's limit stops only that visitor, and the IP is stored as a hash", async () => {
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", SECRET)
    const t = harness()
    for (let i = 0; i < MAX_VISITOR_REQUESTS_PER_HOUR; i++) {
      await t.mutation(api.support.submitSupportRequest, from("203.0.113.7"))
    }
    await expect(t.mutation(api.support.submitSupportRequest, from("203.0.113.7"))).rejects.toThrow(/RATE_LIMITED/)
    await t.mutation(api.support.submitSupportRequest, from("203.0.113.8"))

    const stored = await rows(t)
    expect(stored).toHaveLength(MAX_VISITOR_REQUESTS_PER_HOUR + 1)
    expect(new Set(stored.map((row) => row.visitorHash)).size).toBe(2)
    expect(JSON.stringify(stored)).not.toContain("203.0.113")
  })

  test("calls that name no visitor cannot use up the visitors' shared cap", async () => {
    const t = harness()
    await send(t, MAX_ANONYMOUS_REQUESTS_PER_HOUR)
    await expect(t.mutation(api.support.submitSupportRequest, request())).rejects.toThrow(/RATE_LIMITED/)
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", SECRET)
    await t.mutation(api.support.submitSupportRequest, from("203.0.113.7"))
  })

  test("with the visitor secret set, a call with neither a visitor nor a wallet is refused; the app's two paths still send", async () => {
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", SECRET)
    const t = harness()
    await expect(t.mutation(api.support.submitSupportRequest, request())).rejects.toThrow(/UNAUTHORIZED/)
    await expect(
      t.withIdentity({ subject: "ask-guest:2f6a9c1e-guest" }).mutation(api.support.submitSupportRequest, request()),
    ).rejects.toThrow(/UNAUTHORIZED/)
    expect(await rows(t)).toEqual([])
    // /api/support names the visitor; a signed-in wallet sends under its own.
    await t.mutation(api.support.submitSupportRequest, from("203.0.113.7"))
    await t.withIdentity({ subject: WALLET }).mutation(api.support.submitSupportRequest, request())
    expect(await rows(t)).toHaveLength(2)
  })

  test("the shared cap still bounds all named visitors together", async () => {
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", SECRET)
    const t = harness()
    for (let i = 0; i < MAX_ANONYMOUS_REQUESTS_PER_HOUR; i++) await send(t, 1, from(`198.51.100.${i}`))
    await expect(t.mutation(api.support.submitSupportRequest, from("203.0.113.7"))).rejects.toThrow(/RATE_LIMITED/)
  })

  test("a visitor named without the server's secret is refused", async () => {
    const t = harness()
    await expect(t.mutation(api.support.submitSupportRequest, from("203.0.113.7"))).rejects.toThrow(/UNAUTHORIZED/)
    vi.stubEnv("CONVEX_RATE_LIMIT_SECRET", SECRET)
    await expect(t.mutation(api.support.submitSupportRequest, from("203.0.113.7", "guess"))).rejects.toThrow(/UNAUTHORIZED/)
    expect(await rows(t)).toEqual([])
  })
})

test("past the cap signed-in wallets share, each wallet's first request of the hour is kept and its next refused", async () => {
  const t = harness()
  for (let i = 0; i < MAX_SIGNED_IN_REQUESTS_PER_HOUR; i++) await send(t.withIdentity(walletOf(i + 1)), 1)
  const wallet = t.withIdentity({ subject: WALLET })
  await wallet.mutation(api.support.submitSupportRequest, request())
  await expect(wallet.mutation(api.support.submitSupportRequest, request())).rejects.toThrow()
  // The visitors' caps are their own.
  await t.mutation(api.support.submitSupportRequest, request())
})
