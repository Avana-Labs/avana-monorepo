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

const market = (id: string, apyPct: number): HotMarket => ({
  id,
  product: "lend",
  name: id.toUpperCase(),
  apyPct,
  tvlUsd: 1_000_000,
  active: true,
  iconSymbols: [id.toUpperCase()],
  series: [apyPct, apyPct],
  href: `/lend/markets/${id}`,
  changePct: null,
})

afterEach(() => {
  cleanup()
  state.result = { markets: [], loading: false }
  state.fail = false
})

describe("HotMarketsCard on Portfolio 2's rail", () => {
  it("holds six rows' space while the markets load, so the rail does not move when they arrive", () => {
    state.result = { markets: [], loading: true }
    render(<HotMarketsCard />)
    const card = screen.getByTestId("hot-markets")
    expect(card).toHaveAttribute("aria-busy", "true")
    expect(card.querySelectorAll("li")).toHaveLength(6)
    expect(screen.getByText("Top 6 by APY")).toBeInTheDocument()
    expect(screen.queryByText("No markets to show yet.")).toBeNull()
  })

  it("lists the ranked markets in one column, each linking to its market", () => {
    state.result = { markets: [market("usdc", 5.22), market("gho", 4.1)], loading: false }
    render(<HotMarketsCard />)
    const list = within(screen.getByTestId("hot-markets")).getByRole("list")
    expect(within(list).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/lend/markets/usdc",
      "/lend/markets/gho",
    ])
    expect(within(list).getByText("5.22%")).toBeInTheDocument()
  })

  // P17: icon, name, one short line, the trend and the APY; no delta figure crowding the row.
  it("gives every row its icon and its trend line, and no delta figure", () => {
    state.result = { markets: [{ ...market("usdc", 5.22), changePct: 0.11 }], loading: false }
    render(<HotMarketsCard />)
    const row = within(screen.getByTestId("hot-markets")).getByRole("link")
    // The token icon: its logo, or the letter avatar of a token without one.
    expect(within(row).queryByAltText("USDC") ?? within(row).queryByText("U")).not.toBeNull()
    expect(row.querySelector("svg path")?.getAttribute("d")).toMatch(/^M/)
    expect(within(row).queryByText("+0.11")).toBeNull()
  })

  // P17 (Chrome check of 6d966d9): rows read "WBTC/USDT · US…" and "WETH / USDT … Uniswap v3 Blue-…".
  it("keeps each row to one line, the name alone, with nothing cut by an ellipsis", () => {
    state.result = {
      markets: [
        { ...market("pool", 14.2), product: "borrow", name: "WETH/USDT", iconSymbols: ["WETH", "USDT"] },
        market("usdc", 5.22),
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const card = screen.getByTestId("hot-markets")
    const rows = within(card).getAllByRole("link")
    expect(rows.map((row) => row.querySelector("[data-hot-market-name]")?.textContent)).toEqual(["WETH/USDT", "USDC"])
    for (const row of rows) {
      // Icon, name, trend and APY, side by side: no second line of text under the name.
      expect(row.textContent).toBe(`${row.querySelector("[data-hot-market-name]")!.textContent}${row.lastElementChild!.textContent}`)
    }
    expect(card.querySelectorAll(".truncate, .text-ellipsis, .line-clamp-1")).toHaveLength(0)
  })

  // M34: one small muted label on the card while a row shows its preview; each row keeps to one line (P17).
  it("labels the card Preview while a row shows its preview, and not otherwise", () => {
    state.result = {
      markets: [
        { ...market("pool", 29.6), product: "borrow", name: "WETH/USDC", iconSymbols: ["WETH", "USDC"], preview: true },
        market("usdc", 5.22),
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const card = screen.getByTestId("hot-markets")
    expect(card.querySelector("[data-preview-label]")?.textContent).toBe("Preview")
    const rows = within(card).getAllByRole("link")
    expect(rows.map((row) => row.getAttribute("data-preview"))).toEqual(["true", null])
    expect(rows[0]!.textContent).toBe(`WETH/USDC${rows[0]!.lastElementChild!.textContent}`)
    cleanup()

    state.result = { markets: [market("usdc", 5.22)], loading: false }
    render(<HotMarketsCard />)
    expect(screen.getByTestId("hot-markets").querySelector("[data-preview-label]")).toBeNull()
  })

  // P31: Portfolio's rail asks for large rows beside its compact chart, one step up each: the market tables' 72px rows
  // and 36px icons, a pair's icons overlapping by the same 16px. Without the prop the card keeps 64px rows, 32px icons.
  it("steps its rows and icons up one when asked for large rows, loading or loaded, and keeps them otherwise", () => {
    const classes = (element: Element | null | undefined) => element?.getAttribute("class")?.split(/\s+/) ?? []
    state.result = {
      markets: [
        { ...market("pool", 14.2), product: "borrow", name: "WETH/USDT", iconSymbols: ["WETH", "USDT"] },
        market("usdc", 5.22),
      ],
      loading: false,
    }
    render(<HotMarketsCard rowSize="large" />)
    const [pair, single] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(classes(pair)).toContain("h-[72px]")
    expect(classes(pair?.firstElementChild)).toEqual(expect.arrayContaining(["h-9", "w-14"]))
    expect(classes(pair?.firstElementChild?.lastElementChild)).toEqual(expect.arrayContaining(["left-5", "size-9"]))
    expect(classes(single?.firstElementChild)).toContain("size-9")
    cleanup()

    render(<HotMarketsCard />)
    const [defaultPair, defaultSingle] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(classes(defaultPair)).toContain("h-16")
    expect(classes(defaultPair?.firstElementChild)).toEqual(expect.arrayContaining(["h-8", "w-12"]))
    expect(classes(defaultPair?.firstElementChild?.lastElementChild)).toEqual(expect.arrayContaining(["left-4", "size-8"]))
    expect(classes(defaultSingle?.firstElementChild)).toContain("size-8")
    cleanup()

    // The placeholders hold the large rows' height, so the rail does not move when the markets arrive.
    state.result = { markets: [], loading: true }
    render(<HotMarketsCard rowSize="large" />)
    const placeholder = screen.getByTestId("hot-markets").querySelector("li > div")
    expect(classes(placeholder)).toContain("h-[72px]")
    expect(classes(placeholder?.firstElementChild)).toContain("size-9")
  })

  it("shows its empty state, not a broken page, when a read fails", () => {
    state.fail = true
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    render(<HotMarketsCard />)
    expect(screen.getByText("No markets to show yet.")).toBeInTheDocument()
  })
})
