import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render } from "@testing-library/react"
import { Suspense, type ReactNode } from "react"
import { stubWindowWidth, unstubWindow } from "@/app/lib/ui/__tests__/window-width-test-utils"
import { featuredCarouselSeconds, LoopFeatured } from "../loop-featured"
import type { LoopFeaturedMarket } from "@/app/lib/loop-system/types"

const card = (marketId: string, seeded: boolean, values: number[]): LoopFeaturedMarket => ({
  marketId,
  href: `/loop/markets/${marketId}`,
  category: "stable",
  pairLabel: "USDC / USDT",
  token0Symbol: "USDC",
  token1Symbol: "USDT",
  debtSymbol: "GHO",
  netApyPct: values.at(-1)!,
  series: { values, timestamps: values.map((_, index) => 1_000 + index * 3_600), seeded },
})

const never = new Promise<never>(() => {})
function Hide({ hidden }: { hidden: boolean }) {
  if (hidden) throw never
  return null
}
/** A page kept mounted while another shows: the boundary hides it and runs its layout cleanups, keeping its state. */
function KeptPage({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Hide hidden={hidden} />
      {children}
    </Suspense>
  )
}

describe("Loop Featured carousel", () => {
  it("shows each market's pair, debt, Net APY and a sparkline, linking to its page", () => {
    const { container, getByText } = render(
      <LoopFeatured markets={[card("a", false, [20, 24, 31.5]), card("b", true, [12, 12, 12])]} />,
    )
    expect(getByText("Featured")).toBeTruthy()
    // The marquee repeats its cards in an aria-hidden copy; the assertions read the visible set.
    // The phone rail's cards (the desktop grid repeats the first three).
    const cards = [...container.querySelectorAll('[data-testid="loop-featured-rail"] [data-featured-card]')].filter(
      (node) => !node.closest('[aria-hidden="true"]'),
    )
    expect(cards.map((node) => node.textContent).join(" ")).toContain("31.50%")
    expect(cards.filter((node) => node.textContent?.includes("Net APY"))).toHaveLength(2)
    expect(cards.map((node) => node.getAttribute("href"))).toEqual(["/loop/markets/a", "/loop/markets/b"])
    // The seeded card is marked and draws a flat line through the middle.
    expect(cards[1]!.getAttribute("data-series-seeded")).toBe("true")
    expect(cards[0]!.getAttribute("data-series-seeded")).toBeNull()
    const paths = cards.map((node) => node.querySelector("svg[preserveAspectRatio] path")?.getAttribute("d"))
    expect(paths[1]).toBe("M0,36.000L198,36.000L396,36.000")
    expect(paths[0]).toMatch(/^M0,64\.000L198,[\d.]+L396,8\.000$/)
  })

  // S7-20
  it("never says Preview", () => {
    const { container } = render(<LoopFeatured markets={[{ ...card("p", true, [12.2, 12.4, 12.1]), fixture: true }]} />)
    expect(container.textContent).toContain("12.10%")
    expect(container.textContent).not.toMatch(/preview/i)
  })

  it("renders nothing without featured markets", () => {
    const { container } = render(<LoopFeatured markets={[]} />)
    expect(container.innerHTML).toBe("")
  })
})

describe("Loop Featured in a window of known width", () => {
  beforeEach(cleanup)
  afterEach(() => {
    cleanup()
    unstubWindow()
  })
  const markets = ["a", "b", "c", "d"].map((id) => card(id, false, [20, 24, 31.5]))
  const linked = (host: Element, testId: string) =>
    [...host.querySelectorAll(`[data-testid="${testId}"] [data-featured-card]`)]
      .filter((node) => !node.closest('[aria-hidden="true"]'))
      .map((node) => node.getAttribute("href"))

  it("draws the grid of three alone from 1024, with no arrows", () => {
    stubWindowWidth(1024)
    const { container, queryByRole } = render(<LoopFeatured markets={markets} />)
    expect(linked(container, "loop-featured-grid")).toEqual(["/loop/markets/a", "/loop/markets/b", "/loop/markets/c"])
    expect(container.querySelector('[data-testid="loop-featured-rail"]')).toBeNull()
    expect(queryByRole("button", { name: "Next featured" })).toBeNull()
  })

  it("drops a card's chart tooltip when the page is hidden", () => {
    stubWindowWidth(1024)
    const page = (hidden: boolean) => (
      <KeptPage hidden={hidden}>
        <LoopFeatured markets={markets} />
      </KeptPage>
    )
    const view = render(page(false))
    const first = view.container.querySelector('[data-testid="loop-featured-grid"] [data-featured-card="a"]')!
    first.getBoundingClientRect = () => ({ left: 0, width: 300 }) as DOMRect
    const tooltip = () => first.querySelector(".z-30.w-\\[168px\\]")
    fireEvent.mouseMove(first, { clientX: 290 })
    expect(tooltip()).not.toBeNull()
    view.rerender(page(true))
    view.rerender(page(false))
    expect(tooltip()).toBeNull()
  })

  it("draws the moving rail alone below 1024, every market on it, with its arrows", () => {
    stubWindowWidth(375)
    const { container, getByRole } = render(<LoopFeatured markets={markets} />)
    expect(linked(container, "loop-featured-rail")).toEqual(markets.map((market) => market.href))
    expect(container.querySelector('[data-testid="loop-featured-grid"]')).toBeNull()
    expect(getByRole("button", { name: "Next featured" })).toBeTruthy()
  })
})

describe("featuredCarouselSeconds", () => {
  it("keeps the old Sandbox pace of three cards per 38 s, never faster", () => {
    expect(featuredCarouselSeconds(3)).toBe(38)
    expect(featuredCarouselSeconds(6)).toBe(76)
    expect(featuredCarouselSeconds(1)).toBe(38)
  })
})

describe("sandboxFeaturedReferenceSeries", () => {
  it("draws a Lend Featured reference line that ends at the card's figure", async () => {
    const { sandboxFeaturedReferenceSeries } = await import("@/app/lib/sandbox-mode/featured-reference-paths")
    const values = sandboxFeaturedReferenceSeries(0, 11.6)
    expect(values).toHaveLength(85)
    expect(values[values.length - 1]).toBeCloseTo(11.6, 10)
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.5)
  })
})
