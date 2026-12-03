// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Support Center requests: who a row is recorded under (the wallet from ctx.auth, or none), the input bounds, and the
// hourly caps, one per wallet and one shared by every sender without a wallet.

import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { MAX_ANONYMOUS_REQUESTS_PER_HOUR, MAX_REQUESTS_PER_HOUR } from "../../convex/support"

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

/** Rows as earlier submissions would have left them, `ageMs` ago. */
async function seed(t: ReturnType<typeof harness>, count: number, ageMs: number, wallet?: string) {
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      await ctx.db.insert("supportRequests", {
        wallet,
        category: "account",
        topic: "login",
        message: `earlier request ${i}`,
        status: "new",
        createdAt: Date.now() - ageMs,
      })
    }
  })
}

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
    await seed(t, MAX_REQUESTS_PER_HOUR, HOUR_MS + 1_000, WALLET.toLowerCase())
    await seed(t, MAX_REQUESTS_PER_HOUR - 1, 60_000, WALLET.toLowerCase())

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
    await seed(t, MAX_ANONYMOUS_REQUESTS_PER_HOUR, HOUR_MS + 1_000)
    await seed(t, MAX_ANONYMOUS_REQUESTS_PER_HOUR - 1, 60_000)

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
