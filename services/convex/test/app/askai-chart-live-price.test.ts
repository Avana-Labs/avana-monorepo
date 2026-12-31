// @vitest-environment edge-runtime
// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// A price chart ends on the price the app shows, signed in or out: signed out, no positions are sent with the turn,
// and the ETH chart ended on the chart provider's last close instead of the app's live price.
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, test } from "vitest"
import { api, internal } from "../../convex/_generated/api"
import schema from "../../convex/schema"
import { withLivePrice } from "../../convex/lib/askAI/priceChart"

const modules = import.meta.glob("../../convex/**/*.*s")

function askAITest() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

describe("the prices a chart ends on", () => {
  test("signed out, with no positions sent, are the app's own live prices", async () => {
    const t = askAITest()
    const now = Date.now()
    await t.run((ctx) => ctx.db.insert("tokenPrices", { symbol: "eth", llamaId: "coingecko:ethereum", priceUsd: 3_123.45, source: "defillama", updatedAt: now }))
    const owner = t.withIdentity({ subject: "ask-guest:chart-signed-out" })
    const thread = await owner.mutation(api.askAI.create, { network: "sepolia" })
    const turn = await owner.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Chart ETH, 30 days", clientRequestId: "chart-signed-out" })
    await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    const live = await t.query(internal.askAITools.appPricesForTurn, { turnId: turn.turnId })
    const app = (await t.query(api.prices.getPriceSnapshot, {})).prices.find((row) => row.symbol === "eth")!
    expect(live.find((row) => row.symbol === "eth")?.priceUsd).toBe(app.priceUsd)
    const chart = withLivePrice({ symbol: "ETH", points: [{ t: now - 86_400_000, v: 3_000 }, { t: now - 3_600_000, v: 3_050 }] }, live, now)
    expect(chart.points.at(-1)!.v).toBe(app.priceUsd)
  })
})
