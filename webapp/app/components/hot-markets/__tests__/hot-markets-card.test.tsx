import { cleanup, render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { HotMarket } from "../hot-markets-model"

const state = vi.hoisted(() => ({
  result: { markets: [] as HotMarket[], loading: false },
  fail: false,
}))
vi.mock("../use-hot-markets", () => ({
  useHotMarkets: () => {
    if (state.fail) throw new Error("query failed")
    return state.result
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { HotMarketsCard } from "../hot-markets-card"
import { HotMarketsSkeleton } from "../hot-markets-skeleton"

const market = (id: string, apyPct: number): HotMarket => ({
  id,
  product: "lend",
  name: `${id} Lend`,
  subtitle: "Ethereum Hub",
  apyPct,
  tvlUsd: 1_000_000,
  active: true,
  href: `/lend/markets/${id}`,
  changePct: null,
})

afterEach(() => {
  cleanup()
  state.result = { markets: [], loading: false }
  state.fail = false
})

// Josue (2 Dec 2026), R9: the card on the Lend, Borrow and Loop list pages, at their full width.
describe("HotMarketsCard", () => {
  it("holds six rows' space while the markets load, so the page does not move when they arrive", () => {
    state.result = { markets: [], loading: true }
    render(<HotMarketsCard layout="grid" />)
    const card = screen.getByTestId("hot-markets")
    expect(card).toHaveAttribute("aria-busy", "true")
    expect(card.querySelectorAll("li")).toHaveLength(6)
    expect(screen.getByText("Top 6 by APY")).toBeInTheDocument()
    expect(screen.queryByText("No markets to show yet.")).toBeNull()
  })

  it("lays the rows side by side across a list page, one column on the rail", () => {
    state.result = { markets: [market("usdc", 5.22), market("gho", 4.1)], loading: false }
    const { rerender } = render(<HotMarketsCard layout="grid" />)
    const list = within(screen.getByTestId("hot-markets")).getByRole("list")
    expect(list.className).toMatch(/lg:grid-cols-3/)
    expect(within(list).getAllByRole("link")).toHaveLength(2)
    expect(within(list).getByText("5.22%")).toBeInTheDocument()

    rerender(<HotMarketsCard />)
    expect(within(screen.getByTestId("hot-markets")).getByRole("list").className).toMatch(/divide-y/)
  })

  it("shows its empty state, not a broken page, when a read fails", () => {
    state.fail = true
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    render(<HotMarketsCard layout="grid" />)
    expect(screen.getByText("No markets to show yet.")).toBeInTheDocument()
  })

  it("gives page skeletons the card's own frame: its header and six rows in the same grid", () => {
    render(<HotMarketsSkeleton className="mt-7" />)
    const skeleton = screen.getByTestId("hot-markets-skeleton")
    expect(skeleton.className).toMatch(/mt-7/)
    const grid = skeleton.lastElementChild as HTMLElement
    expect(grid.className).toMatch(/lg:grid-cols-3/)
    expect(grid.children).toHaveLength(6)
  })
})
