// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/** Images on a question (upload, checks, kept with the chat) and the CoinGecko price chart (parse, cache, widget). */
import { register as registerAgent } from "@convex-dev/agent/test"
import { register as registerRateLimiter } from "@convex-dev/rate-limiter/test"
import { convexTest } from "convex-test"
import { describe, expect, it, vi } from "vitest"
import schema from "../../convex/schema"
import { api, internal } from "../../convex/_generated/api"
import { UNSENT_UPLOAD_AGE_MS } from "../../convex/askAI"
import type { Id } from "../../convex/_generated/dataModel"
import { ASK_AI_IMAGE_LIMITS } from "../../convex/lib/askAI/config"
import {
  chartRangeFromPrompt,
  downsamplePoints,
  fetchCoinGeckoChart,
  isPriceChartRequest,
  loadPriceChart,
  parseLlamaChart,
  parseMarketChart,
} from "../../convex/lib/askAI/priceChart"
import { isValidPriceChartWidget } from "../../convex/lib/askAI/widgets"
import { ASK_AI_NEWS_DOMAINS } from "../../convex/askAIAgent"

const modules = import.meta.glob("../../convex/**/*.*s")
function setup() {
  const t = convexTest(schema, modules)
  registerAgent(t)
  registerRateLimiter(t)
  return t
}

type T = ReturnType<typeof setup>
/**
 * An uploaded file. The deployment records the upload's Content-Type on its `_storage` row; convex-test records
 * only size and hash, so the test writes the type onto the row itself.
 */
const store = (t: T, bytes: number, type: string) =>
  t.run(async (ctx) => {
    const id = await ctx.storage.store(new Blob([new Uint8Array(bytes)], { type }))
    await (ctx.db as unknown as { patch: (id: string, value: object) => Promise<void> }).patch(id, { contentType: type })
    return id
  })

describe("images on a question", () => {
  it("hands out upload URLs with no daily limit per person, only to a session", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:images-quota" })
    for (let i = 0; i < 25; i += 1) expect(typeof (await guest.mutation(api.askAI.generateImageUploadUrl, {}))).toBe("string")
    await expect(t.mutation(api.askAI.generateImageUploadUrl, {})).rejects.toThrow()
  })

  it("stores checked images on the turn, shows them in the chat, and passes their URLs to the model", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:images-send" })
    const thread = await guest.mutation(api.askAI.create, {})
    const png = await store(t, 1_000, "image/png")
    const jpeg = await store(t, 2_000, "image/jpeg")
    // An image with no words still asks something.
    const turn = await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: " ", clientRequestId: "img-1", imageStorageIds: [png, jpeg] })
    const row = await t.run((ctx) => ctx.db.get(turn.turnId))
    expect(row).toMatchObject({ prompt: ASK_AI_IMAGE_LIMITS.defaultPrompt, imageStorageIds: [png, jpeg] })
    const shown = await guest.query(api.askAI.messageImages, { threadId: thread.threadId })
    expect(shown).toHaveLength(1)
    expect(shown[0]).toMatchObject({ promptMessageId: turn.promptMessageId })
    expect(shown[0]!.images.map((image) => image.contentType)).toEqual(["image/png", "image/jpeg"])
    expect(shown[0]!.images.every((image) => typeof image.url === "string")).toBe(true)
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    expect(claimed?.attachments?.map((file) => file.contentType)).toEqual(["image/png", "image/jpeg"])
  })

  it("refuses files Ask AI does not take and another asker's upload, and takes any number of images", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:images-checks" })
    const thread = await guest.mutation(api.askAI.create, {})
    const send = (ids: Id<"_storage">[], id: string, who = guest, threadId = thread.threadId) =>
      who.mutation(api.askAI.enqueueTurn, { threadId, prompt: "What is this?", clientRequestId: id, imageStorageIds: ids })
    await expect(send([await store(t, 10, "application/zip")], "c1")).rejects.toThrow(/File type not supported/)
    // A 6 MB image goes through (the one size limit is 50 MB).
    await send([await store(t, 6 * 1024 * 1024, "image/png")], "c2")
    const three = [await store(t, 10, "image/png"), await store(t, 10, "image/webp"), await store(t, 10, "image/gif")]
    await send(three, "c3")
    const other = t.withIdentity({ subject: "ask-guest:images-other" })
    const otherThread = await other.mutation(api.askAI.create, {})
    await expect(send([three[0]!], "c5", other, otherThread.threadId)).rejects.toThrow(/no longer available/)
  })

  it("takes a PDF and a Markdown file, sends them to the model as files with their names, and asks about the file", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:files-send" })
    const thread = await guest.mutation(api.askAI.create, {})
    const pdf = await store(t, 2_000, "application/pdf")
    const md = await store(t, 300, "text/markdown")
    const png = await store(t, 100, "image/png")
    const turn = await guest.mutation(api.askAI.enqueueTurn, {
      threadId: thread.threadId,
      prompt: "",
      clientRequestId: "f1",
      imageStorageIds: [pdf, md, png],
      imageNames: ["report.pdf", "notes.md", "chart.png"],
    })
    const row = await t.run((ctx) => ctx.db.get(turn.turnId))
    expect(row?.prompt).toBe(ASK_AI_IMAGE_LIMITS.defaultFilePrompt)
    const shown = await guest.query(api.askAI.messageImages, { threadId: thread.threadId })
    expect(shown[0]!.images.map((file) => [file.contentType, file.name])).toEqual([
      ["application/pdf", "report.pdf"],
      ["text/markdown", "notes.md"],
      ["image/png", "chart.png"],
    ])
    const claimed = await t.mutation(internal.askAI.claimQueuedTurn, { turnId: turn.turnId })
    expect(claimed?.attachments?.map((file) => [file.contentType, file.name])).toEqual([
      ["application/pdf", "report.pdf"],
      ["text/markdown", "notes.md"],
      ["image/png", "chart.png"],
    ])
    expect(claimed?.attachments?.every((file) => file.url.startsWith("http"))).toBe(true)
  })

  it("refuses a file over 50 MB and a message whose files pass 50 MB together, before a message is spent", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:files-size" })
    const thread = await guest.mutation(api.askAI.create, {})
    const send = (ids: Id<"_storage">[], id: string) =>
      guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Read this", clientRequestId: id, imageStorageIds: ids })
    const max = ASK_AI_IMAGE_LIMITS.maxBytes
    expect(max).toBe(50 * 1024 * 1024)
    const tooBig = await store(t, max + 1, "application/pdf")
    await expect(send([tooBig], "s1")).rejects.toThrow(/Files up to 50 MB each/)
    // Exactly 50 MB is taken.
    await send([await store(t, max, "application/pdf")], "s2")
    const half = max / 2 + 1
    await expect(send([await store(t, half, "application/pdf"), await store(t, half, "text/csv")], "s3")).rejects.toThrow(
      /Up to 50 MB of files per message/,
    )
    const turns = await t.run((ctx) => ctx.db.query("askAITurns").collect())
    expect(turns).toHaveLength(1)
  })

  it("sweeps only stray uploads: off-list or over 50 MB and unclaimed; keeps every allowed file", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:files-sweep" })
    const thread = await guest.mutation(api.askAI.create, {})
    const zip = await store(t, 10, "application/zip")
    const untyped = await t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(10)])))
    const huge = await store(t, ASK_AI_IMAGE_LIMITS.maxBytes + 1, "image/png")
    const image = await store(t, 10, "image/webp")
    const pdf = await store(t, 10, "application/pdf")
    const docx = await store(t, 10, "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
    const sent = await store(t, 10, "image/png")
    await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Look", clientRequestId: "w1", imageStorageIds: [sent] })
    // A file a question carries is kept even if its type later left the list.
    await t.run((ctx) => (ctx.db as unknown as { patch: (id: string, value: object) => Promise<void> }).patch(sent, { contentType: "application/zip" }))

    const result = await t.mutation(internal.askAI.sweepStrayUploads, {})
    expect(result).toEqual({ scanned: 7, deleted: 3 })
    const exists = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null)
    for (const id of [zip, untyped, huge]) expect(await exists(id)).toBe(false)
    for (const id of [image, pdf, docx, sent]) expect(await exists(id)).toBe(true)
    // An upload older than the window is left to earlier runs.
    expect(await t.mutation(internal.askAI.sweepStrayUploads, { after: Date.now() + 1 })).toEqual({ scanned: 0, deleted: 0 })
  })

  it("deletes an allowed upload no question carries once it is a day old, and never one a question carries", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    try {
      const start = Date.UTC(2026, 11, 20, 12, 0)
      vi.setSystemTime(start)
      const t = setup()
      const guest = t.withIdentity({ subject: "ask-guest:files-unsent" })
      const thread = await guest.mutation(api.askAI.create, {})
      const unsent = await store(t, 10, "application/pdf")
      const sent = await store(t, 10, "image/png")
      await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Look", clientRequestId: "u1", imageStorageIds: [sent] })
      const exists = (id: Id<"_storage">) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null)

      // Just under a day old: both stay.
      vi.setSystemTime(start + UNSENT_UPLOAD_AGE_MS - 60_000)
      await t.mutation(internal.askAI.sweepStrayUploads, {})
      expect(await exists(unsent)).toBe(true)
      expect(await exists(sent)).toBe(true)

      // Past a day: the unsent file goes, the sent one stays with its chat.
      vi.setSystemTime(start + UNSENT_UPLOAD_AGE_MS + 60 * 60 * 1_000)
      expect(await t.mutation(internal.askAI.sweepStrayUploads, {})).toEqual({ scanned: 2, deleted: 1 })
      expect(await exists(unsent)).toBe(false)
      expect(await exists(sent)).toBe(true)
      const shown = await guest.query(api.askAI.messageImages, { threadId: thread.threadId })
      expect(shown[0]!.images.map((file) => file.storageId)).toEqual([sent])

      // A pass over all older uploads reads only files past a day old and still keeps the sent one.
      const fresh = await store(t, 10, "application/pdf")
      expect(await t.mutation(internal.askAI.sweepStrayUploads, { after: 0, aged: true })).toEqual({ scanned: 1, deleted: 0 })
      expect(await exists(fresh)).toBe(true)
      expect(await exists(sent)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps a deleted chat, its turns, messages and images stored, and hides it from its owner", async () => {
    const t = setup()
    const guest = t.withIdentity({ subject: "ask-guest:images-delete" })
    const thread = await guest.mutation(api.askAI.create, {})
    const image = await store(t, 10, "image/png")
    await guest.mutation(api.askAI.enqueueTurn, { threadId: thread.threadId, prompt: "Look", clientRequestId: "d1", imageStorageIds: [image] })
    await t.run(async (ctx) => {
      for (const turn of await ctx.db.query("askAITurns").collect()) await ctx.db.patch(turn._id, { status: "failed" })
    })
    expect((await guest.mutation(api.askAI.forget, { threadId: thread.threadId })).forgotten).toBe(true)

    // Everything stays stored as a record.
    expect(await t.run((ctx) => ctx.db.system.get(image))).not.toBeNull()
    expect(await t.run((ctx) => ctx.db.query("askAIImages").collect())).toHaveLength(1)
    expect(await t.run((ctx) => ctx.db.query("askAITurns").collect())).toHaveLength(1)
    const row = await t.run((ctx) => ctx.db.query("askAIThreads").first())
    expect(row).toMatchObject({ threadId: thread.threadId, status: "deleted" })
    expect(typeof row?.deletedAt).toBe("number")

    // Gone for its owner: list, search and direct reads.
    expect(await guest.query(api.askAI.list, { includeArchived: true })).toEqual([])
    expect(await guest.query(api.askAI.searchThreads, { query: "Look" })).toEqual([])
    await expect(guest.query(api.askAI.messageImages, { threadId: thread.threadId })).rejects.toThrow(/Thread not found/)
  })
})

const DAY = 86_400_000
const body = (n: number, start = 1_797_000_000_000, step = DAY / 24) => ({ prices: Array.from({ length: n }, (_, i) => [start + i * step, 3_000 + i]) })
const fetcherFor = (calls: string[], fail = false) => async (url: string) => {
  calls.push(url)
  if (fail) return new Response("rate limited", { status: 429 })
  return new Response(JSON.stringify(body(721)), { status: 200, headers: { "content-type": "application/json" } })
}

describe("price charts", () => {
  it("reads CoinGecko rows, keeps them in order and at most 200 points", () => {
    expect(parseMarketChart({ prices: [[2, 5], [1, 4], [3, Number.NaN], ["x", 1], [4, -1]] })).toEqual([{ t: 1, v: 4 }, { t: 2, v: 5 }])
    const points = parseMarketChart(body(721))
    const down = downsamplePoints(points)
    expect(down).toHaveLength(200)
    expect(down[0]).toEqual(points[0])
    expect(down.at(-1)).toEqual(points.at(-1))
  })

  it("picks the range and tells a chart from a rate question", () => {
    expect(chartRangeFromPrompt("ETH last 14 days")).toBe("30D")
    expect(chartRangeFromPrompt("BTC over the past year")).toBe("1Y")
    expect(chartRangeFromPrompt("ETH today")).toBe("1D")
    expect(chartRangeFromPrompt("chart ETH")).toBe("30D")
    expect(isPriceChartRequest("chart the USDC supply APY")).toBe(false)
    expect(isPriceChartRequest("ETH vs BTC")).toBe(true)
    expect(isPriceChartRequest("what's the ETH price")).toBe(false)
  })

  it("reads a token with a past window as a price chart, never a rate, projection or move", () => {
    for (const prompt of ["Show me ETH over 30 days", "BTC last week", "ETH over the past year", "SOL for 3 months", "ETH ytd", "WBTC 90d"])
      expect(isPriceChartRequest(prompt), prompt).toBe(true)
    expect(chartRangeFromPrompt("Show me ETH over 30 days")).toBe("30D")
    for (const prompt of [
      "USDC APY over 30 days",
      "ETH borrow rate last week",
      "what will I earn on USDC over 30 days",
      "supply 1000 USDC for 1 year",
      "if ETH drops 20% in 1 day",
      "why did ETH fall last week",
      "ETH next 30 days",
      "ETH today",
    ])
      expect(isPriceChartRequest(prompt), prompt).toBe(false)
  })

  it("sends the CoinGecko key in its header, never in the URL", async () => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const fetcher = async (url: string, init?: RequestInit) => {
      seen.push({ url, headers: init?.headers as Record<string, string> })
      return new Response(JSON.stringify(body(10)))
    }
    await fetchCoinGeckoChart("ethereum", "7D", { fetcher, env: { COINGECKO_API_KEY: "demo-key" } })
    await fetchCoinGeckoChart("ethereum", "7D", { fetcher, env: { COINGECKO_PRO_API_KEY: "pro-key" } })
    expect(seen[0]!.url).toBe("https://api.coingecko.com/api/v3/coins/ethereum/market_chart?vs_currency=usd&days=7")
    expect(seen[0]!.headers["x-cg-demo-api-key"]).toBe("demo-key")
    expect(seen[1]!.url.startsWith("https://pro-api.coingecko.com/")).toBe(true)
    expect(seen[1]!.headers["x-cg-pro-api-key"]).toBe("pro-key")
    expect(seen.every((row) => !row.url.includes("key"))).toBe(true)
  })

  it("builds the widget, caches each series, and serves a stale one when CoinGecko fails", async () => {
    const t = setup()
    const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as Parameters<typeof loadPriceChart>[0]
    const calls: string[] = []
    const now = 1_797_100_000_000
    const first = await loadPriceChart(ctx, { symbols: ["WBTC", "cbBTC", "NOPE"], range: "30D" }, { fetcher: fetcherFor(calls), env: {}, now })
    expect(calls).toHaveLength(2)
    expect(first.unavailable).toEqual(["NOPE"])
    expect(isValidPriceChartWidget(first.widget!)).toBe(true)
    expect(first.widget).toMatchObject({ type: "price_chart", range: "30D", currency: "usd", asOf: now })
    expect(first.widget!.series.map((s) => [s.symbol, s.coingeckoId, s.tradingViewSymbol])).toEqual([
      ["WBTC", "wrapped-bitcoin", null],
      ["cbBTC", "coinbase-wrapped-btc", null],
    ])
    expect(first.widget!.series[0]!.points).toHaveLength(200)
    expect(first.summary!.series[0]).toMatchObject({ symbol: "WBTC", firstUsd: 3_000, lastUsd: 3_720 })
    // Inside the TTL the cache answers.
    await loadPriceChart(ctx, { symbols: ["WBTC"], range: "30D" }, { fetcher: fetcherFor(calls), env: {}, now: now + 60_000 })
    expect(calls).toHaveLength(2)
    // Past it, a failed read falls back to the cached series.
    const stale = await loadPriceChart(ctx, { symbols: ["WBTC"], range: "30D" }, { fetcher: fetcherFor(calls, true), env: {}, now: now + 2 * DAY })
    // CoinGecko, then DefiLlama, both refused.
    expect(calls).toHaveLength(4)
    expect(calls[3]).toBe("https://coins.llama.fi/chart/coingecko:wrapped-bitcoin?span=120&period=6h")
    expect(stale.widget?.asOf).toBe(now)
    // Nothing cached and nothing read: no chart.
    const none = await loadPriceChart(ctx, { symbols: ["SOL"], range: "1Y" }, { fetcher: fetcherFor(calls, true), env: {}, now })
    expect(none).toEqual({ widget: null, summary: null, unavailable: ["SOL"] })
  })

  it("draws from DefiLlama when CoinGecko refuses the server ('Chart ETH, 30 days' had no chart)", async () => {
    const t = setup()
    const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as Parameters<typeof loadPriceChart>[0]
    const calls: string[] = []
    const fetcher = async (url: string) => {
      calls.push(url)
      if (url.includes("coingecko.com")) return new Response("forbidden", { status: 403 })
      const prices = Array.from({ length: 120 }, (_, i) => ({ timestamp: 1_797_000_000 + i * 21_600, price: 1_500 + i }))
      return new Response(JSON.stringify({ coins: { "coingecko:ethereum": { symbol: "ETH", prices } } }), { status: 200 })
    }
    const chart = await loadPriceChart(ctx, { symbols: ["ETH"], range: "30D" }, { fetcher, env: {}, now: 1_797_100_000_000 })
    expect(calls).toEqual([
      "https://api.coingecko.com/api/v3/coins/ethereum/market_chart?vs_currency=usd&days=30",
      "https://coins.llama.fi/chart/coingecko:ethereum?span=120&period=6h",
    ])
    expect(chart.unavailable).toEqual([])
    expect(chart.widget!.series[0]!.points).toHaveLength(120)
    // Seconds become milliseconds, as CoinGecko's rows are.
    expect(chart.widget!.series[0]!.points[0]).toEqual({ t: 1_797_000_000_000, v: 1_500 })
    expect(chart.summary!.series[0]).toMatchObject({ symbol: "ETH", firstUsd: 1_500, lastUsd: 1_619 })
    expect(parseLlamaChart({ coins: { "coingecko:ethereum": { prices: [{ timestamp: 2, price: 5 }, { timestamp: 1, price: -1 }] } } }, "ethereum")).toEqual([
      { t: 2_000, v: 5 },
    ])
  })

  it("draws the stored daily closes when both providers fail or send too little ('Chart ETH, 30 days')", async () => {
    const t = setup()
    const ctx = { runQuery: t.query, runMutation: t.mutation } as unknown as Parameters<typeof loadPriceChart>[0]
    const now = Date.parse("2026-12-23T12:00:00Z")
    await t.run(async (ctx) => {
      for (let i = 0; i < 40; i += 1) {
        const day = new Date(now - (39 - i) * DAY).toISOString().slice(0, 10)
        await ctx.db.insert("tokenPricesHistory", { symbol: "eth", day, priceUsd: 1_700 + i, updatedAt: now - (39 - i) * DAY })
      }
    })
    // CoinGecko refuses, DefiLlama answers with an empty series: neither throws past the fallbacks.
    const fetcher = async (url: string) =>
      url.includes("coingecko.com") ? new Response("busy", { status: 429 }) : new Response(JSON.stringify({ coins: {} }), { status: 200 })
    const chart = await loadPriceChart(ctx, { symbols: ["ETH"], range: "30D" }, { fetcher, env: {}, now })
    expect(chart.unavailable).toEqual([])
    const points = chart.widget!.series[0]!.points
    // The last 30 days and today: 31 closes, oldest first.
    expect(points).toHaveLength(31)
    expect(points.at(-1)).toEqual({ t: Date.parse("2026-12-23T00:00:00Z"), v: 1_739 })
    expect(isValidPriceChartWidget(chart.widget!)).toBe(true)
    // One close a day cannot draw a day: 1D stays unavailable rather than a two-point line.
    const day = await loadPriceChart(ctx, { symbols: ["ETH"], range: "1D" }, { fetcher, env: {}, now })
    expect(day.widget).toBeNull()
  })

  it("rejects a widget beyond the contract's bounds", () => {
    const series = (n: number) => ({ symbol: "ETH", name: "Ethereum", coingeckoId: "ethereum", tradingViewSymbol: null, points: Array.from({ length: n }, (_, i) => ({ t: i, v: 1 })) })
    const ok = { type: "price_chart" as const, range: "7D" as const, currency: "usd" as const, series: [series(2)], asOf: 1 }
    expect(isValidPriceChartWidget(ok)).toBe(true)
    expect(isValidPriceChartWidget({ ...ok, series: [series(201)] })).toBe(false)
    expect(isValidPriceChartWidget({ ...ok, series: [series(2), series(2), series(2), series(2)] })).toBe(false)
  })
})

describe("news search", () => {
  it("keeps to finance and crypto newsrooms", () => {
    for (const domain of ["finance.yahoo.com", "reuters.com", "coindesk.com", "theblock.co", "bloomberg.com", "cnbc.com"]) expect(ASK_AI_NEWS_DOMAINS).toContain(domain)
    expect(ASK_AI_NEWS_DOMAINS.length).toBeLessThanOrEqual(100)
  })
})
