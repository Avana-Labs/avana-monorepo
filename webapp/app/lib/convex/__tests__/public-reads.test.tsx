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
import { resetPublicReads } from "../public-reads"
import { useFastQuery } from "../use-fast-query"

const BASE = "https://store.test"
let requests: string[]
let copy: () => Response
const file = (value: unknown, extra: object = {}) => () => new Response(JSON.stringify({ value, at: Date.now(), ...extra }))
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_EDGE_BLOB_BASE", BASE)
  resetPublicReads()
  Object.assign(convex, { asked: [], answer: undefined })
  requests = []
  copy = file([{ slug: "usdc" }])
  vi.stubGlobal("fetch", async (url: string) => {
    requests.push(url.replace(BASE, ""))
    return copy()
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("answers every reader of a published query from one file, and Convex is never asked", async () => {
  const { result } = renderHook(() => [useFastQuery(api.hubAssets.list, {}), useFastQuery(api.hubAssets.list, {})])
  await waitFor(() => expect(result.current[0]).toEqual([{ slug: "usdc" }]))
  expect(result.current[1]).toBe(result.current[0])
  expect(requests).toEqual(["/edge/hubAssets-list.json"])
  expect(convex.asked).toEqual([])
})

it("reads the fee rules, rates and clocks out of the explorers file, in one request", async () => {
  copy = file([], { also: { "edge/frontendFee-getConfig.json": { maxBps: 10 }, "edge/fx-getFxRates.json": null } })
  const { result } = renderHook(() => ({
    explorers: useFastQuery(api.deployments.explorers, {}),
    fees: useFastQuery(api.frontendFee.getConfig, {}),
    rates: useFastQuery(api.fx.getFxRates, {}),
  }))
  await waitFor(() => expect(result.current).toEqual({ explorers: [], fees: { maxBps: 10 }, rates: null }))
  expect(requests).toEqual(["/edge/deployments-explorers.json"])
  expect(convex.asked).toEqual([])
})

it("subscribes to Convex when the copy is missing, old, or an older deployment left a read out of it", async () => {
  for (const failing of [() => new Response("", { status: 404 }), () => new Response(JSON.stringify({ value: [], at: Date.now() - 3_600_000 })), file([])]) {
    resetPublicReads()
    copy = failing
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

it("checks once a minute in use, once a sample untouched, never hidden, and keeps the values through one failed check", async () => {
  vi.useFakeTimers()
  let visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility as DocumentVisibilityState)
  const { result } = renderHook(() => useFastQuery(api.hubAssets.list, {}))
  await act(() => vi.advanceTimersByTimeAsync(10))
  const first = result.current
  expect(first).toBeDefined()
  requests = []
  for (let step = 0; step < 24; step++) {
    window.dispatchEvent(new Event("pointermove"))
    await act(() => vi.advanceTimersByTimeAsync(5_000))
  }
  expect(requests).toHaveLength(2)
  expect(result.current).toBe(first)
  copy = () => new Response("", { status: 500 })
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  requests = []
  await act(() => vi.advanceTimersByTimeAsync(600_000))
  expect(requests).toHaveLength(2)
  visibility = "hidden"
  requests = []
  await act(() => vi.advanceTimersByTimeAsync(3_600_000))
  expect(requests).toEqual([])
  // The rows are still on the page, whatever failed since.
  expect(result.current).toBe(first)
})
