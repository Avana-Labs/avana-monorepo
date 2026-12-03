import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const navigation = vi.hoisted(() => ({ pathname: "/ask" }))

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
}))

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { RouteContentSkeleton } from "@/app/components/loading-states"
import { IDENTITY_ROW_CLASS } from "@/app/components/hero-contract-line"

describe("Focused route loading", () => {
  afterEach(cleanup)

  beforeEach(() => {
    navigation.pathname = "/ask"
  })

  it.each(["/ask", "/actions/borrow/borrow"])(
    "does not render the generic product skeleton before %s initializes",
    (pathname) => {
      navigation.pathname = pathname
      const { container } = render(<RouteContentSkeleton />)

      expect(container.querySelector('[data-testid="focused-route-pending"]')).toBeInTheDocument()
      expect(container.querySelector(".skeleton-shimmer")).toBeNull()
    },
  )

  it.each([
    ["/borrow", "borrow-page-skeleton"],
    ["/lend", "lend-page-skeleton"],
    ["/borrow/markets/uni-v3-bluechip-weth-usdt", "borrow-pool-detail-skeleton"],
    ["/borrow/assets/usdc", "borrow-asset-detail-skeleton"],
    ["/lend/markets/eth", "lend-market-detail-skeleton"],
  ])("renders the bespoke %s loading layout", (pathname, testId) => {
    navigation.pathname = pathname
    const { getByTestId, queryByTestId } = render(<RouteContentSkeleton />)

    expect(getByTestId(testId)).toBeInTheDocument()
    expect(queryByTestId("product-route-pending")).not.toBeInTheDocument()
  })

  // QA window (2 Dec 2026): the panel and the chart moved down when the page replaced a shorter shell line. Since C13
  // the line is the identity row of chips: the shell's row and every chip in it are one chip tall (min-h-6, h-6), as
  // the loaded row's are, so the page replaces the shell without moving.
  it.each(["/borrow/markets/uni-v3-bluechip-weth-usdt", "/lend/markets/eth", "/loop/markets/v4-usdc-usdt--gho"])(
    "keeps the identity row one chip tall in the %s shell",
    (pathname) => {
      navigation.pathname = pathname
      const { getByTestId } = render(<RouteContentSkeleton />)
      const row = getByTestId("detail-contract-line-skeleton")
      expect(row.className).toBe(IDENTITY_ROW_CLASS)
      expect(row.className).toMatch(/\bmin-h-6\b/)
      for (const chip of Array.from(row.children)) expect(chip.className).toMatch(/\bh-6\b/)
    },
  )
})
