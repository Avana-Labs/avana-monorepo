import { cleanup, render } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, expect, it, vi } from "vitest"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import { buildHeroFeedFromConvexSeries } from "@/app/lib/chart-feeds"
import { compactHeroFeeds, isCompactChartFeed } from "@/app/lib/chart-feeds/compact"

const seen = vi.hoisted(() => ({ details: [] as unknown[] }))

vi.mock("../pool-detail-client", () => ({
  PoolDetailClient: ({ detail }: { detail: unknown }) => {
    seen.details.push(detail)
    return <div data-testid="pool-detail" />
  },
}))
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({
  SiweConvexProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

import { BorrowMarketDetailClientShell } from "../page-client-shell"

afterEach(() => {
  cleanup()
  seen.details.length = 0
})

const DAY_MS = 86_400_000
const series = (base: number) =>
  Array.from({ length: 120 }, (_, index) => ({
    t: new Date(Date.UTC(2026, 11, 21) - (119 - index) * DAY_MS).toISOString().slice(0, 10),
    v: base + index,
  }))

// The page sends the chart history compact; the sections under the shell still read whole feeds from `detail`.
it("hands the page the whole hero feeds, built back from their compact form", () => {
  const heroFeed = buildHeroFeedFromConvexSeries(series(1000), "usdCompact")!
  const heroBorrowedFeed = buildHeroFeedFromConvexSeries(series(400), "usdCompact")!
  const heroUtilizationFeed = buildHeroFeedFromConvexSeries(series(10), "percent")!
  const wire = compactHeroFeeds({ heroFeed, heroBorrowedFeed, heroUtilizationFeed })
  expect(Object.values(wire).every((feed) => feed && isCompactChartFeed(feed))).toBe(true)

  const detail = { id: "market-one" } as unknown as PoolDetail
  const { rerender } = render(<BorrowMarketDetailClientShell detail={detail} heroFeeds={wire} />)
  expect(seen.details).toHaveLength(1)
  expect(seen.details[0]).toEqual({ id: "market-one", heroFeed, heroBorrowedFeed, heroUtilizationFeed })

  // Rendered again with the same page data, the sections keep the same detail (their memos stay).
  rerender(<BorrowMarketDetailClientShell detail={detail} heroFeeds={wire} />)
  expect(seen.details[1]).toBe(seen.details[0])
})

it("passes a detail without chart history through as it is", () => {
  const detail = { id: "market-two" } as unknown as PoolDetail
  render(<BorrowMarketDetailClientShell detail={detail} />)
  expect(seen.details[0]).toBe(detail)
})
