import { cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  data: null as unknown,
  markets: [] as { id: string; symbol: string; apyPct: number; tvlUsd: number; active: boolean; chainId?: number; hub?: string; assetId?: number }[],
}))

vi.mock("@/convex/_generated/api", () => ({ api: { hubAssets: { allocationBySlug: "hubAssets:allocationBySlug" } } }))
vi.mock("@/app/lib/convex/use-fast-query", () => ({ useFastQuery: () => state.data }))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({ SiweConvexProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock("@/app/components/hot-markets/use-umbrella-markets", () => ({
  useUmbrellaMarkets: () => ({ markets: state.markets, loading: false }),
}))

import { DetailSpokeDistribution } from "../spoke-distribution"

const HUB = "0x00000000000000000000000000000000000000aa"
const allocation = (extraRows: unknown[] = []) => ({
  idleUsd: 1_000_000,
  slices: [{ chainId: 11155111, hub: HUB, assetId: "3" }],
  rows: [{ spoke: "0x01", kind: "cdp", owedUsd: 2_000_000, headroomUsd: 500_000 }, ...extraRows],
})
const market = (over: Partial<(typeof state.markets)[number]> = {}) => ({
  id: "11155111:0xstake",
  symbol: "GHO",
  apyPct: 4,
  tvlUsd: 250_000,
  active: true,
  chainId: 11155111,
  hub: HUB.toUpperCase().replace("0X", "0x"),
  assetId: 3,
  ...over,
})

afterEach(() => {
  cleanup()
  state.data = null
  state.markets = []
})

describe("ChainSpokeDistribution's Umbrella row", () => {
  it("adds Umbrella's stake on this Hub asset, read from the stake markets, after the Spokes", () => {
    state.data = allocation()
    state.markets = [market()]
    const { container } = render(<DetailSpokeDistribution slug="sepolia-ethereum-gho" symbol="GHO" />)
    const rows = [...container.querySelectorAll("tbody tr")]
    expect(rows.map((row) => row.getAttribute("data-spoke-kind"))).toEqual(["borrow", "umbrella"])
    expect(rows[1]!.textContent).toContain("staked as cover")
  })

  it("leaves Umbrella out before its read answers, for another Hub asset, and with nothing staked", () => {
    state.data = allocation()
    for (const markets of [[], [market({ assetId: 4 })], [market({ chainId: 1 })], [market({ tvlUsd: 0 })]]) {
      state.markets = markets
      const { container, unmount } = render(<DetailSpokeDistribution slug="sepolia-ethereum-gho" symbol="GHO" />)
      expect(container.querySelector("[data-spoke-kind=umbrella]")).toBeNull()
      expect(container.querySelectorAll("tbody tr")).toHaveLength(1)
      unmount()
    }
  })

  it("keeps the index's own Umbrella row (Sandbox) and adds no second one", () => {
    state.data = allocation([{ spoke: "umbrella", kind: "umbrella", owedUsd: 0, headroomUsd: 0, stakedUsd: 25_000_000 }])
    state.markets = [market()]
    const { container } = render(<DetailSpokeDistribution slug="gho" symbol="GHO" />)
    expect(container.querySelectorAll("[data-spoke-kind=umbrella]")).toHaveLength(1)
  })

  it("shows no split while no Spoke has borrowed, even with draw room and Umbrella cover", () => {
    state.data = { ...allocation(), rows: [{ spoke: "0x01", kind: "cdp", owedUsd: 0, headroomUsd: 5_000_000 }] }
    state.markets = [market()]
    const { container } = render(<DetailSpokeDistribution slug="sepolia-ethereum-usdt" symbol="USDT" />)
    expect(container.querySelector("[data-testid=spoke-distribution]")).toBeNull()
  })
})
