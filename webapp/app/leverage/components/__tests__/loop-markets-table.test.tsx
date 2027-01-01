import type { AnchorHTMLAttributes } from "react"
import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/leverage",
  useRouter: () => ({ push: router.push, replace: vi.fn(), prefetch: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({
    prefetch: _prefetch,
    transitionTypes: _transitionTypes,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: unknown; transitionTypes?: unknown }) => <a {...props} />,
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import { fireEvent, screen } from "@testing-library/react"
import type { LoopMarketRow } from "@/app/lib/loop-system/types"
import {
  ExploreLoopsMarketsTable,
  groupLoopRows,
  loopGroupTvlUsd,
  loopMarketIdOf,
} from "../explore-loops-markets-table"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { marketHref } from "@/app/lib/market-address/book"
import { actionLinkState } from "@/app/lib/action-system/action-links"

const row = (overrides: Partial<LoopMarketRow> = {}): LoopMarketRow => ({
  href: "/leverage/markets/usdc-usdt",
  category: "stable",
  swapFeeApr: "4.10%",
  protocol: "USDC / USDT",
  protocolIconSymbol: "USDC",
  token0Symbol: "USDC",
  token1Symbol: "USDT",
  fee: "StablePair",
  asset: "GHO",
  borrowApy: "5.00%",
  kind: "Loop",
  apy: "12.30%",
  apyLabel: "Net APY",
  partnerRewards: "10.0x",
  collateralFactor: 0.73,
  capacityFilledPct: 40,
  ...overrides,
})

afterEach(() => cleanup())

// CF leaves the table for the Collateral sub-line, which flips to the loop type on hover.
describe("Loop markets table without a CF column", () => {
  const renderTable = (rows: LoopMarketRow[]) =>
    render(asViewer(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />))

  it("still sorts by CF, from the Collateral header", () => {
    const { container } = renderTable([
      row({ href: "/a", protocol: "A / A", collateralFactor: 0.73, apy: "12.00%" }),
      row({ href: "/b", protocol: "B / B", collateralFactor: 0.85, apy: "5.00%" }),
      row({ href: "/c", protocol: "C / C", collateralFactor: 0.5, apy: "20.00%" }),
    ])
    const order = () =>
      [...container.querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td:nth-child(1) a")!.getAttribute("href"))
    expect(order()).toEqual(["/c", "/a", "/b"])
    fireEvent.click(screen.getByRole("button", { name: /^Max LTV/ }))
    expect(order()).toEqual(["/b", "/a", "/c"])
    fireEvent.click(screen.getByRole("button", { name: /^Max LTV/ }))
    expect(order()).toEqual(["/c", "/a", "/b"])
  })
})

describe("Loop markets table columns and row action", () => {
  const renderTable = (rows: LoopMarketRow[]) => render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)

  it("ends each row on a small grey Leverage button, no icon, then its menu, opening that market's Loop", () => {
    router.push.mockClear()
    const { container } = renderTable([row({ href: marketHref("loop", "usdc-usdt--usdt") })])
    const cell = container.querySelector("tbody tr")!.lastElementChild!
    expect(cell.getAttribute("class")).toContain("lg:table-cell")
    const button = cell.querySelector("button")!
    expect(button.textContent).toBe("Leverage")
    for (const name of ["bg-muted", "rounded-radius-control-secondary", "text-[12px]", "px-2.5", "py-1.5"]) expect(button).toHaveClass(name)
    expect(button.querySelector("svg")).toBeNull()
    expect(screen.getByRole("button", { name: "Leverage" })).toBe(button)
    expect(cell.querySelector('[data-testid="row-more-menu"]')).not.toBeNull()
    fireEvent.click(button)
    expect(router.push).toHaveBeenCalledWith("/leverage/sandbox/uniswap-v4-loop-stable/usdc-usdt?borrow=usdt&action=open")
    expect(actionLinkState("/leverage/sandbox/uniswap-v4-loop-stable/usdc-usdt?borrow=usdt&action=open")?.market).toBe("usdc-usdt--usdt")
  })

  it("reads the market's id from its page link", () => {
    expect(loopMarketIdOf(marketHref("loop", "eth-usdt--usdt"))).toBe("eth-usdt--usdt")
    expect(loopMarketIdOf("/leverage/markets/eth-usdt--usdt")).toBe("eth-usdt--usdt")
    expect(loopMarketIdOf("/leverage/markets/a%3Ab--c")).toBe("a:b--c")
  })
})

// At 768-1023 the Borrowable column cut "Wrapped BTC" to "Wrapped …": there it names the ticker instead.
describe("Loop table Borrowable name", () => {
  it("shows the ticker below lg and the full name from lg", () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={[row({ asset: "WBTC" })]} pageSize={12} />)
    const name = container.querySelector("tbody tr td:nth-child(2) a")!
    const ticker = [...name.querySelectorAll("span.lg\\:hidden")].map((node) => node.textContent)
    const full = [...name.querySelectorAll("span.lg\\:inline")].map((node) => node.textContent)
    expect(ticker[0]).toBe("WBTC")
    expect(full[0]).toBe("Wrapped BTC")
  })
})

// German "Netto-APY" was cut to "Netto-A…" at 1024: a long translation wraps under the header instead.
describe("Loop table Net APY header", () => {
  it("wraps a long label instead of cutting it", () => {
    render(<ExploreLoopsMarketsTable rows={[row()]} pageSize={12} />)
    const label = screen.getAllByRole("button", { name: /^Net APY/ }).at(-1)!.querySelector("span")!
    expect(label).toHaveClass("line-clamp-2")
    expect(label).not.toHaveClass("truncate")
  })
})

describe("Loop table groups", () => {
  const rows = [
    row({ href: "/s1", category: "stable", protocol: "USDC / USDT", apy: "9.00%", tvlUsd: 1_000_000, poolSlug: "usdc-usdt", chainId: 1 }),
    // The same pool lent against a second debt: counted once in its group's size.
    row({ href: "/s2", category: "stable", protocol: "USDC / USDT", asset: "USDT", apy: "15.00%", tvlUsd: 1_000_000, poolSlug: "usdc-usdt", chainId: 1 }),
    row({ href: "/b1", category: "blue-chip", protocol: "WETH / USDT", apy: "40.00%", tvlUsd: 2_500_000, poolSlug: "weth-usdt", chainId: 1 }),
    row({ href: "/b2", category: "blue-chip", protocol: "WBTC / USDT", apy: "60.00%", tvlUsd: 500_000, poolSlug: "wbtc-usdt", chainId: 1 }),
  ]

  it("sums each group's pools once", () => {
    const groups = groupLoopRows(rows)
    expect(groups.map((group) => group.category)).toEqual(["blue-chip", "stable"])
    expect(groups.map((group) => loopGroupTvlUsd(group.rows))).toEqual([3_000_000, 1_000_000])
  })

  it("draws one table per group under its title and size, sorts inside each group, and has no # column or count line", () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)
    const sections = [...container.querySelectorAll('[data-testid="loop-group"]')]
    expect(sections.map((section) => section.querySelector("h2")!.textContent)).toEqual([
      "Blue-chip Leverage · $3.00M",
      "Stable Leverage · $1.00M",
    ])
    for (const section of sections) expect(section.querySelector("h2")!.nextElementSibling).toBeNull()
    const hrefs = () =>
      sections.map((section) =>
        [...section.querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td:nth-child(1) a")!.getAttribute("href")),
      )
    expect(hrefs()).toEqual([["/b2", "/b1"], ["/s2", "/s1"]])
    fireEvent.click(screen.getAllByRole("button", { name: /^Net APY/ }).at(-1)!)
    expect(hrefs()).toEqual([["/b1", "/b2"], ["/s1", "/s2"]])
    expect(container.querySelectorAll("th")[0]!.textContent).not.toContain("#")
    expect([...container.querySelectorAll("th")].some((th) => th.textContent === "#")).toBe(false)
    // The group's title names the loop type: no row repeats it.
    expect(container.querySelector("tbody")!.textContent).not.toContain("Leverage ·")
    expect(container.querySelector("tbody")!.textContent).not.toMatch(/Stable Leverage|Blue-chip Leverage/)
  })

  it("puts Borrowable right after Collateral, figures and their headers on the right", () => {
    const { container } = render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)
    const headers = [...container.querySelector("thead tr")!.children].map((th) => th.textContent)
    expect(headers.slice(0, 4)).toEqual(["Collateral·Max LTV", "Borrowable", "Target leverage", "Net APY↓"])
    for (const th of [...container.querySelector("thead tr")!.children].slice(2, 5)) expect(th).toHaveClass("text-end")
  })
})
