import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

/**
 * Convex bill: market data comes from its published copy, with no subscription; Convex is asked only when the copy fails.
 */
const convex = vi.hoisted(() => ({ asked: [] as string[], answer: undefined as unknown }))
vi.mock("convex/react", async () => {
  const { getFunctionName } = await import("convex/server")
  return {
    useQuery: (query: never, args: unknown) => {
      if (args === "skip") return undefined
      convex.asked.push(getFunctionName(query))
      return convex.answer
    },
  }
})
vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => false }))
import { api } from "@/convex/_generated/api"
import { readPublicOnce, resetPublicReads } from "../public-reads"
import { useFastQuery } from "../use-fast-query"

const BASE = "https://store.test"
let requests: string[]
let copy: () => Response
/** The index: the explorers copy, naming each file's time. */
let index: () => Response
const INDEX = "/edge/deployments-explorers.json"
/** /api/q: the same read answered by Convex once per CDN copy. Down unless a test says otherwise. */
let route: (url: string) => Response
const answered = (value: unknown, extra: object = {}) => new Response(JSON.stringify({ value, ...extra }))
const file = (value: unknown, extra: object = {}) => () => new Response(JSON.stringify({ value, at: Date.now(), ...extra }))
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_EDGE_BLOB_BASE", BASE)
  resetPublicReads()
  Object.assign(convex, { asked: [], answer: undefined })
  requests = []
  copy = file([{ slug: "usdc" }])
  index = () => new Response("", { status: 404 })
  route = () => new Response("", { status: 502 })
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url.replace(BASE, ""))
    if (url.startsWith("/api/q")) return route(decodeURIComponent(url))
    return url.endsWith(INDEX) ? index() : copy()
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

it("answers every reader of a published query from one file, and Convex is never asked", async () => {
  const { result } = renderHook(() => [useFastQuery(api.hubAssets.list, {}), useFastQuery(api.hubAssets.list, {})])
  await waitFor(() => expect(result.current[0]).toEqual([{ slug: "usdc" }]))
  expect(result.current[1]).toBe(result.current[0])
  expect(requests).toEqual(["/edge/hubAssets-list.json"])
  expect(convex.asked).toEqual([])
})

it("answers one read outside a page from the same file, and again from the copy in hand", async () => {
  expect(await readPublicOnce("markets:listMarketSnapshots")).toEqual([{ slug: "usdc" }])
  expect(await readPublicOnce("markets:listMarketSnapshots")).toEqual([{ slug: "usdc" }])
  expect(requests).toEqual(["/edge/markets-listMarketSnapshots.json"])
  expect(convex.asked).toEqual([])
  // Neither the file nor /api/q: the caller asks Convex.
  copy = () => new Response("", { status: 404 })
  expect(await readPublicOnce("loop:markets")).toBeUndefined()
})

it("reads the fee rules, rates and clocks out of the explorers file, in one request", async () => {
  index = file([], { also: { "edge/frontendFee-getConfig.json": { maxBps: 10 }, "edge/fx-getFxRates.json": null } })
  const { result } = renderHook(() => ({
    explorers: useFastQuery(api.deployments.explorers, {}),
    fees: useFastQuery(api.frontendFee.getConfig, {}),
    rates: useFastQuery(api.fx.getFxRates, {}),
  }))
  await waitFor(() => expect(result.current).toEqual({ explorers: [], fees: { maxBps: 10 }, rates: null }))
  expect(requests).toEqual(["/edge/deployments-explorers.json"])
  expect(convex.asked).toEqual([])
})

// The cliff: when Convex stopped publishing, every open tab subscribed, and Convex ran each market query again for each
// of them at every sample. The same read now comes from /api/q, which Convex answers once per CDN copy.
it("reads /api/q, not a subscription, when the file is missing or old", async () => {
  for (const failing of [() => new Response("", { status: 404 }), () => new Response(JSON.stringify({ value: [], at: Date.now() - 3_600_000 }))]) {
    resetPublicReads()
    index = copy = failing
    route = (url) => (url.includes("deployments:explorers") ? answered([], { also: { "edge/frontendFee-getConfig.json": { maxBps: 7 } } }) : answered([{ slug: "dai" }]))
    const { result, unmount } = renderHook(() => ({ fees: useFastQuery(api.frontendFee.getConfig, {}), assets: useFastQuery(api.hubAssets.list, {}) }))
    await waitFor(() => expect(result.current).toEqual({ fees: { maxBps: 7 }, assets: [{ slug: "dai" }] }))
    expect(convex.asked).toEqual([])
    unmount()
  }
})

it("subscribes to Convex only when /api/q fails too, or an older deployment left a read out of the copy", async () => {
  for (const failing of [() => new Response("", { status: 404 }), file([])]) {
    resetPublicReads()
    index = failing
    convex.answer = { maxBps: 7 }
    const { result, unmount } = renderHook(() => useFastQuery(api.frontendFee.getConfig, {}))
    await waitFor(() => expect(result.current).toEqual({ maxBps: 7 }))
    unmount()
  }
})

it("never asks Convex for the addresses a wallet approves through the copy", async () => {
  convex.answer = []
  renderHook(() => useFastQuery(api.deployments.routers, {}))
  expect(convex.asked).toContain("deployments:routers")
  expect(requests).toEqual([])
})

// COST BUDGET: a tab asks the CDN for one small file per sample (5 minutes), and for nothing while hidden.
it("checks the index alone, once a sample, never hidden, and keeps the values through a failure", async () => {
  vi.useFakeTimers()
  const written = Date.now()
  index = () => file([], { files: { "edge/hubAssets-list.json": written } })()
  let visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility as DocumentVisibilityState)
  const { result } = renderHook(() => useFastQuery(api.hubAssets.list, {}))
  await act(() => vi.advanceTimersByTimeAsync(10))
  const first = result.current
  expect(first).toBeDefined()
  requests = []
  // An hour of use: 12 samples.
  for (let step = 0; step < 720; step++) {
    window.dispatchEvent(new Event("pointermove"))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
  }
  expect(requests.every((url) => url === INDEX)).toBe(true)
  expect(requests.length).toBeLessThanOrEqual(12)
  expect(requests.length).toBeGreaterThanOrEqual(8)
  expect(result.current).toBe(first)
  // An hour untouched but on screen: still no more than one a sample.
  requests = []
  await act(() => vi.advanceTimersByTimeAsync(3_600_000))
  expect(requests.length).toBeLessThanOrEqual(12)
  expect(requests.length).toBeGreaterThanOrEqual(8)
  index = copy = () => new Response("", { status: 500 })
  await act(() => vi.advanceTimersByTimeAsync(600_000))
  visibility = "hidden"
  requests = []
  await act(() => vi.advanceTimersByTimeAsync(3_600_000))
  expect(requests).toEqual([])
  // The rows are still on the page, whatever failed since.
  expect(result.current).toBe(first)
  expect(convex.asked).toEqual([])
})

// COST BUDGET: what a detail page and the Rewards page show to everyone is 0 Convex subscriptions per tab.
it("takes a detail page's and the Rewards page's public reads from /api/q, with no subscription", async () => {
  route = (url) => answered({ from: url.slice(url.indexOf("f=") + 2, url.indexOf("&")) })
  const { result } = renderHook(() => [
    useFastQuery(api.contractAddresses.listPoolAddresses, { poolSlug: "usdc-usdt" }),
    useFastQuery(api.oracle.config, { chainId: 1, scope: "pool", slug: "usdc-usdt" }),
    useFastQuery(api.holders.top, { chainId: 1, scope: "pool", slug: "usdc-usdt" }),
    useFastQuery(api.markets.getRecentTransactions, { scope: "pool", slug: "usdc-usdt", limit: 20 }),
    useFastQuery(api.wallet.rewards.leaderboard, {}),
    useFastQuery(api.wallet.referrals.leaderboard, {}),
  ])
  await waitFor(() => expect(result.current.every((answer) => answer !== undefined)).toBe(true))
  expect(result.current.map((answer) => (answer as unknown as { from: string }).from)).toEqual([
    "contractAddresses:listPoolAddresses",
    "oracle:config",
    "holders:top",
    "markets:getRecentTransactions",
    "wallet/rewards:leaderboard",
    "wallet/referrals:leaderboard",
  ])
  expect(convex.asked).toEqual([])
  expect(requests).toHaveLength(6)
})

it("asks for such a read again only when its copy has served its time, while the page is in use", async () => {
  vi.useFakeTimers()
  index = file([], { files: {} })
  route = () => answered([])
  renderHook(() => [useFastQuery(api.markets.getRecentTransactions, { scope: "pool", slug: "a" }), useFastQuery(api.contractAddresses.listPoolAddresses, { poolSlug: "a" })])
  await act(() => vi.advanceTimersByTimeAsync(10))
  requests = []
  for (let step = 0; step < 120; step++) {
    window.dispatchEvent(new Event("pointermove"))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
  }
  // Ten minutes: the transactions (three minutes a copy) at most three times, the addresses (an hour) not once.
  const asked = requests.filter((url) => url.startsWith("/api/q"))
  expect(asked.filter((url) => url.includes("getRecentTransactions")).length).toBeLessThanOrEqual(3)
  expect(asked.filter((url) => url.includes("getRecentTransactions")).length).toBeGreaterThanOrEqual(2)
  expect(asked.filter((url) => url.includes("listPoolAddresses"))).toHaveLength(0)
  expect(convex.asked).toEqual([])
})

it("fetches a file again only when the index names a newer one", async () => {
  vi.useFakeTimers()
  let written = Date.now()
  index = () => file([], { files: { "edge/hubAssets-list.json": written } })()
  const { result } = renderHook(() => useFastQuery(api.hubAssets.list, {}))
  await act(() => vi.advanceTimersByTimeAsync(10))
  // Unchanged for an hour: still good, and never fetched again.
  await act(() => vi.advanceTimersByTimeAsync(3_600_000))
  expect(requests.filter((url) => url !== INDEX)).toHaveLength(1)
  expect(convex.asked).toEqual([])
  written = Date.now()
  copy = file([{ slug: "gho" }])
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(requests.filter((url) => url !== INDEX)).toHaveLength(2)
  expect(result.current).toEqual([{ slug: "gho" }])
})

it("paints a file written hours ago when the index still names it, its prices as fresh as the index", async () => {
  const written = Date.now() - 6 * 3_600_000
  const prices = { prices: [{ symbol: "usdc", priceUsd: 1, updatedAt: written - 1_000 }], status: { updatedAt: written - 1_000 } }
  copy = () => new Response(JSON.stringify({ value: prices, at: written }))
  index = file([], { files: { "edge/prices-getPriceSnapshot.json": written } })
  const { result } = renderHook(() => useFastQuery(api.prices.getPriceSnapshot, {}))
  await waitFor(() => expect(result.current).toBeDefined())
  expect(Date.now() - result.current!.prices[0]!.updatedAt).toBeLessThan(5_000)
  expect(Date.now() - result.current!.status.updatedAt!).toBeLessThan(5_000)
  expect(convex.asked).toEqual([])
})
