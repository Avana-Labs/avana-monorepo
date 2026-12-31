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
  href: `/earn/assets/${id}`,
  changePct: null,
})

afterEach(() => {
  cleanup()
  state.result = { markets: [], loading: false }
  state.fail = false
})

describe("HotMarketsCard on Portfolio 2's rail", () => {

  // Icon, name over its caption, the trend in the middle, then the APY in black over its change.
  it("gives every row its icon, its trend and its APY over the change, green up and red down", () => {
    state.result = {
      markets: [
        { ...market("usdc", 5.22), changePct: 0.11 },
        { ...market("gho", 4.1), changePct: -0.25 },
      ],
      loading: false,
    }
    render(<HotMarketsCard />)
    const [up, down] = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    // The token icon: its logo, or the letter avatar of a token without one.
    expect(within(up!).queryByAltText("USDC") ?? within(up!).queryByText("U")).not.toBeNull()
    expect(up!.querySelector("[data-hot-market-apy]")?.className).toContain("text-foreground")
    const rise = up!.querySelector("[data-hot-market-change]")!
    expect(rise.textContent).toBe("\u25B2 0.11%")
    expect(rise.className).toContain("text-success")
    const fall = down!.querySelector("[data-hot-market-change]")!
    expect(fall.textContent).toBe("\u25BC 0.25%")
    expect(fall.className).toContain("text-danger")
  })

  it("shows no change line for a change that rounds to 0.00%", () => {
    state.result = { markets: [{ ...market("usdc", 5.22), changePct: 0 }, { ...market("gho", 4), changePct: 0.4 }], loading: false }
    render(<HotMarketsCard />)
    const rows = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(rows.map((row) => row.querySelector("[data-hot-market-change]") !== null)).toEqual([false, true])
  })

  // The only green in a row is its change; no "+X%" after an Earn market, so the trend is longer.
  it("names an Earn market with no green premium after it", () => {
    state.result = { markets: [{ ...market("usdg", 2.78), name: "USDG", priceUsd: 1 }], loading: false }
    render(<HotMarketsCard />)
    const row = screen.getByTestId("hot-markets").querySelector("a")!
    expect(row.querySelector("[data-testid='risk-premium-label']")).toBeNull()
    expect(row.querySelector("[data-hot-market-caption]")?.textContent).toMatch(/^Earn/)
  })

  // From lg: the APY and the product under the name, and a button-styled label naming the action, inside the one link.
  it("names each row's rate, product and action, with no control inside the link", () => {
    state.result = {
      markets: [
        { ...market("weth-usdt", 79.66), product: "loop", name: "WETH / USDT" },
        { ...market("weth-usdt-pool", 41.62), product: "borrow", name: "WETH / USDT" },
        { ...market("gho", 6.61), product: "umbrella", name: "GHO" },
        { ...market("usdg", 2.78), name: "USDG" },
      ],
      loading: false,
    }
    render(<HotMarketsCard panel />)
    const rows = within(screen.getByTestId("hot-markets")).getAllByRole("link")
    expect(rows.map((row) => row.querySelector("[data-hot-market-rate]")?.textContent)).toEqual([
      "79.66% APY · Leverage",
      "41.62% APY · Borrow",
      "6.61% APY · Umbrella",
      "2.78% APY · Earn",
    ])
    expect(rows.map((row) => row.querySelector("[data-hot-market-action]")?.textContent)).toEqual([
      "Leverage",
      "Borrow",
      "Deposit",
      "Deposit",
    ])
    for (const row of rows) expect(row.querySelector("a, button")).toBeNull()
  })
})
