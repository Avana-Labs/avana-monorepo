import { cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { BorrowPoolRow, DexGroup } from "@/app/lib/borrow-market-rows"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { CollateralPoolsTable } from "../collateral-pools-table"

const SPOKE = "0xabcdef0000000000000000000000000000000001"

const pool = {
  id: "weth-usdc-uniswap-v3-ethereum",
  name: "WETH / USDC",
  venue: "Uniswap v3",
  feeTier: "0.30%",
  tvlUsd: 65_800_000,
  spoke: SPOKE,
  spokeLabel: "Uniswap v3 Blue-Chip LPs",
  dexId: "uniswap",
  dexLabel: "Uniswap",
  ltv: 78,
  dexes: [{ id: "uniswap", label: "Uniswap" }],
  borrowableTokens: [],
  aprMin: 3.9,
  aprMax: 3.9,
  availableUsd: 25_000_000,
  riskPremiumBps: 20,
  capacityFilledPct: 40,
  visuals: [
    { symbol: "WETH", shortLabel: "W", bgClass: "bg-indigo-100", textClass: "text-indigo-700" },
    { symbol: "USDC", shortLabel: "U", bgClass: "bg-sky-100", textClass: "text-sky-700" },
  ],
  constituents: [],
  collateralExampleUsd: 1000,
  trendUp: true,
} as unknown as BorrowPoolRow

const groups = [
  { dex: { id: "uniswap", label: "Uniswap" }, spokes: [{ spoke: { id: SPOKE, label: "Uniswap v3 Blue-Chip LPs" }, rows: [pool] }] },
] as unknown as DexGroup[]

/** A desktop window (md and up), where each Spoke has its own Collateral / Borrowable tabs. */
function desktopWindow() {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes("min-width"),
      media: query,
      addEventListener() {},
      removeEventListener() {},
    }),
  })
}

function renderTable() {
  const view = render(
    asViewer(
      <CollateralPoolsTable
        groups={groups}
        borrowAssetsBySpoke={{}}
        onViewMarket={vi.fn()}
        onUseAsCollateral={vi.fn()}
        onBorrowAsset={vi.fn()}
      />,
      true,
    ),
  )
  const section = within(view.getByTestId("borrow-spoke-section"))
  // The Spoke's own tabs: the ones on its bar (the page's phone switch sits above every Spoke, md:hidden).
  const tab = (name: "Collateral" | "Borrowable") => section.getByRole("button", { name })
  return { ...view, section, tab }
}

const underlined = (element: Element) => element.className.split(/\s+/).includes("border-brand")

beforeEach(desktopWindow)
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
})

// 24 Dec: /borrow?tab=borrowable opened every desktop Spoke on Collateral, whatever the link said; the phone switch
// followed the address. Until a Spoke's own tabs are used, it opens on the address's tab.
describe("Borrow's Spokes on desktop open on the link's tab", () => {
  it("opens /borrow?tab=borrowable on Borrowable on the first load", () => {
    window.history.replaceState(null, "", "/borrow?tab=borrowable")
    const { section, tab } = renderTable()
    expect(underlined(tab("Borrowable"))).toBe(true)
    expect(underlined(tab("Collateral"))).toBe(false)
    expect(section.getByText("No assets match your filter.")).toBeInTheDocument()
    expect(section.queryByText("WETH / USDC")).toBeNull()
  })

  it("opens a plain /borrow on Collateral", () => {
    window.history.replaceState(null, "", "/borrow")
    const { section, tab } = renderTable()
    expect(underlined(tab("Collateral"))).toBe(true)
    expect(section.getByText("WETH / USDC")).toBeInTheDocument()
  })

  it("lets the Spoke's own tabs take over after the first load", () => {
    window.history.replaceState(null, "", "/borrow?tab=borrowable")
    const { section, tab } = renderTable()
    fireEvent.click(tab("Collateral"))
    expect(underlined(tab("Collateral"))).toBe(true)
    expect(section.getByText("WETH / USDC")).toBeInTheDocument()
    fireEvent.click(tab("Borrowable"))
    expect(underlined(tab("Borrowable"))).toBe(true)
    expect(section.queryByText("WETH / USDC")).toBeNull()
  })
})
