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

describe("Route content skeleton", () => {
  afterEach(cleanup)

  beforeEach(() => {
    navigation.pathname = "/ask"
  })

  // T1 (3 Dec 2026): only the detail pages have a route loading state, and only the Portfolio waits behind the
  // onboarding gate. The list pages, home, Rewards, Ask and action pages draw their own page (or keep the one being
  // left) instead of a generic skeleton that looked like none of them.
  it.each(["/", "/earn", "/borrow", "/loop", "/rewards", "/swap", "/ask", "/actions/borrow", "/portfolios"])(
    "draws nothing for %s, which has no loading shell",
    (pathname) => {
      navigation.pathname = pathname
      const { container } = render(<RouteContentSkeleton />)

      expect(container.firstChild).toBeNull()
    },
  )

  it.each([
    ["/borrow/collateral/uni-v3-bluechip-weth-usdt", "borrow-pool-detail-skeleton"],
    ["/borrow/assets/usdc", "borrow-asset-detail-skeleton"],
    ["/earn/assets/eth", "lend-market-detail-skeleton"],
    ["/loop/markets/v4-usdc-usdt--gho", "loop-market-detail-skeleton"],
  ])("renders the %s detail shell", (pathname, testId) => {
    navigation.pathname = pathname
    const { getByTestId } = render(<RouteContentSkeleton />)

    expect(getByTestId(testId)).toBeInTheDocument()
  })

  // /dashboard is the Portfolio's old address, rewritten to /portfolio: the page keeps that pathname.
  it.each(["/portfolio", "/dashboard"])(
    "holds the Portfolio's place on %s while the gate checks the wallet",
    (pathname) => {
      navigation.pathname = pathname
      const { getByRole } = render(<RouteContentSkeleton />)

      const main = getByRole("status", { name: "Loading" }).querySelector("main")
      expect(main?.className).toBe("container mx-auto px-3 py-6 sm:px-4 md:py-10")
      // The greeting's line, then the Portfolio's grid: the main column and, from lg, the rail to its right.
      expect(main?.firstElementChild?.children[1]?.className).toBe(
        "grid gap-10 lg:grid-cols-[minmax(0,1fr)_268px] lg:grid-rows-[auto_1fr] lg:gap-x-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:gap-x-12",
      )
      // The hero reads the net value, the chart, then the summary, as the page's does on a phone.
      expect(main?.querySelector("section .md\\:row-start-2")).not.toBeNull()
    },
  )

  // QA window (2 Dec 2026): the panel and the chart moved down when the page replaced a shorter shell line. Since C13
  // the line is the identity row of chips: the shell's row and every chip in it are one chip tall (min-h-6, h-6), as
  // the loaded row's are, so the page replaces the shell without moving.
  it.each(["/borrow/collateral/uni-v3-bluechip-weth-usdt", "/earn/assets/eth", "/loop/markets/v4-usdc-usdt--gho"])(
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
