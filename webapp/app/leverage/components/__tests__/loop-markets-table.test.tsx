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
  loopMarketIdOf,
} from "../explore-loops-markets-table"
import { TABLE_ACTION_BUTTON } from "@/app/lib/ui/table-row-hover"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { ActionIcon } from "@/app/components/action-icon"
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
      [...container.querySelectorAll("tbody tr")].map((tr) => tr.querySelector("td:nth-child(2) a")!.getAttribute("href"))
    expect(order()).toEqual(["/c", "/a", "/b"])
    fireEvent.click(screen.getByRole("button", { name: /^Max LTV/ }))
    expect(order()).toEqual(["/b", "/a", "/c"])
    fireEvent.click(screen.getByRole("button", { name: /^Max LTV/ }))
    expect(order()).toEqual(["/c", "/a", "/b"])
  })
})

// The columns were uneven, with an empty band after Utilization at the right edge. The figure
// columns now share the room evenly and each row ends on its Loop button, as Lend's Deposit and Borrow's Pledge do.
describe("Loop markets table columns and row action", () => {
  const renderTable = (rows: LoopMarketRow[]) => render(<ExploreLoopsMarketsTable rows={rows} pageSize={12} />)

  it("ends each row on a Loop button styled as Lend's Deposit and Borrow's Pledge, opening that market's Loop", () => {
    router.push.mockClear()
    const { container } = renderTable([row({ href: marketHref("loop", "usdc-usdt--usdt") })])
    const cell = container.querySelector("tbody tr")!.lastElementChild!
    expect(cell.getAttribute("class")).toContain("lg:table-cell")
    const button = cell.querySelector("button")!
    expect(button.textContent).toBe("Leverage")
    for (const name of TABLE_ACTION_BUTTON.split(" ")) expect(button.getAttribute("class")).toContain(name)
    // The list tables' row button: the loop icon (hidden from assistive tech) in front of the label "Leverage".
    expect(screen.getByRole("button", { name: "Leverage" })).toBe(button)
    const content = button.firstElementChild
    expect(content?.lastElementChild?.textContent).toBe("Leverage")
    const icon = content?.firstElementChild
    expect(icon?.tagName.toLowerCase()).toBe("svg")
    expect(icon?.outerHTML).toBe(
      render(<ActionIcon label="loop" className="size-3.5 shrink-0" />).container.innerHTML,
    )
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
    const name = container.querySelector("tbody tr td:nth-child(3) a")!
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
