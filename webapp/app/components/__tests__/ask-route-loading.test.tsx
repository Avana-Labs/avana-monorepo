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

  // QA window (2 Dec 2026): the loaded header's contract line is as tall as its address slot (min-h-8), the shell's was
  // one 15px line, so the panel and the chart moved 19px down when the page replaced the shell.
  it.each(["/borrow/markets/uni-v3-bluechip-weth-usdt", "/lend/markets/eth", "/loop/markets/v4-usdc-usdt--gho"])(
    "reserves the contract line's address slot in the %s shell",
    (pathname) => {
      navigation.pathname = pathname
      const { getByTestId } = render(<RouteContentSkeleton />)
      expect(getByTestId("detail-contract-line-skeleton").querySelector(".min-h-8")).not.toBeNull()
    },
  )

  // The list pages render Hot markets at a fixed height between the featured row and the filters; the route skeleton
  // holds the same frame there, so nothing moves when the page replaces it.
  it.each([
    ["/lend", "lend-skeleton-carousel", "lend-skeleton-filters"],
    ["/borrow", "borrow-skeleton-carousel", "borrow-skeleton-filters"],
  ])("holds Hot markets' frame between the featured row and the filters on %s", (pathname, above, below) => {
    navigation.pathname = pathname
    const { getByTestId } = render(<RouteContentSkeleton />)
    const card = getByTestId("hot-markets-skeleton")

    expect(getByTestId(above).compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(card.compareDocumentPosition(getByTestId(below)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})
