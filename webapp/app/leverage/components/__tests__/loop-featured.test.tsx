import { describe, expect, it } from "vitest"
import { render } from "@testing-library/react"
import { LoopFeatured } from "../loop-featured"
import type { LoopFeaturedMarket } from "@/app/lib/loop-system/types"

const card = (marketId: string, seeded: boolean, values: number[]): LoopFeaturedMarket => ({
  marketId,
  href: `/leverage/markets/${marketId}`,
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
    // The phone rail's cards (the desktop grid repeats the first three).
    const cards = [...container.querySelectorAll('[data-testid="loop-featured-rail"] [data-featured-card]')].filter(
      (node) => !node.closest('[aria-hidden="true"]'),
    )
    expect(cards.map((node) => node.textContent).join(" ")).toContain("31.50%")
    expect(cards.filter((node) => node.textContent?.includes("Net APY"))).toHaveLength(2)
    expect(cards.map((node) => node.getAttribute("href"))).toEqual(["/leverage/markets/a", "/leverage/markets/b"])
    // The seeded card is marked and draws a flat line through the middle.
    expect(cards[1]!.getAttribute("data-series-seeded")).toBe("true")
    expect(cards[0]!.getAttribute("data-series-seeded")).toBeNull()
    const paths = cards.map((node) => node.querySelector("svg[preserveAspectRatio] path")?.getAttribute("d"))
    expect(paths[1]).toBe("M0,36.000L198,36.000L396,36.000")
    expect(paths[0]).toMatch(/^M0,64\.000L198,[\d.]+L396,8\.000$/)
  })
})
