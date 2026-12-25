import { cleanup, renderHook, waitFor } from "@testing-library/react"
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
/** The index: the explorers copy, naming each file's time. */
let index: () => Response
const INDEX = "/edge/deployments-explorers.json"
/** /api/q: the same read answered by Convex once per CDN copy. Down unless a test says otherwise. */
let route: (url: string) => Response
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

it("never asks Convex for the addresses a wallet approves through the copy", async () => {
  convex.answer = []
  renderHook(() => useFastQuery(api.deployments.routers, {}))
  expect(convex.asked).toContain("deployments:routers")
  expect(requests).toEqual([])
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
