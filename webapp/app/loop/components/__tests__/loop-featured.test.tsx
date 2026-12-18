import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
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

describe("Loop Featured carousel", () => {
  it("shows each market's pair, debt, Net APY and a sparkline, linking to its page", () => {
    const { container, getByText } = render(
      <LoopFeatured markets={[card("a", false, [20, 24, 31.5]), card("b", true, [12, 12, 12])]} />,
    )
    expect(getByText("Featured")).toBeTruthy()
    // The marquee repeats its cards in an aria-hidden copy; the assertions read the visible set.
    const cards = [...container.querySelectorAll("[data-featured-card]")].filter(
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

  // M34: a market under 14 days of history shows its preview line and figure with a small muted label.
  it("labels a preview card under its Net APY, and only that card", () => {
    const preview = { ...card("p", true, [12.2, 12.4, 12.1]), preview: true }
    const { container } = render(<LoopFeatured markets={[preview, card("r", false, [20, 24, 31.5])]} />)
    const cards = [...container.querySelectorAll("[data-featured-card]")].filter(
      (node) => !node.closest('[aria-hidden="true"]'),
    )
    expect(cards[0]!.getAttribute("data-preview")).toBe("true")
    expect(cards[0]!.querySelector("[data-preview-label]")?.textContent).toContain("Preview")
    expect(cards[0]!.textContent).toContain("12.10%")
    expect(cards[1]!.getAttribute("data-preview")).toBeNull()
    expect(cards[1]!.querySelector("[data-preview-label]")).toBeNull()
  })

  it("renders nothing without featured markets", () => {
    const { container } = render(<LoopFeatured markets={[]} />)
    expect(container.innerHTML).toBe("")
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
