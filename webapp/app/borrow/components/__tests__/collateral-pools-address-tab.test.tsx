import { cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import {
  collateralPremiumLabel,
  type BorrowPoolRow,
  type BorrowableAsset,
  type DexGroup,
} from "@/app/lib/borrow-market-rows"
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

/** A desktop window (md and up), where each Spoke's bar carries the Collateral / Borrowable tabs. */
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

function renderTable(borrowAssetsBySpoke: Record<string, BorrowableAsset[]> = {}) {
  const view = render(
    asViewer(
      <CollateralPoolsTable
        groups={groups}
        borrowAssetsBySpoke={borrowAssetsBySpoke}
        onViewMarket={vi.fn()}
        onUseAsCollateral={vi.fn()}
        onBorrowAsset={vi.fn()}
      />,
      true,
    ),
  )
  const section = within(view.getByTestId("borrow-spoke-section"))
  // The Spoke's own tabs: the ones on its bar (the page's phone switch sits above every Spoke, md:hidden).
  const tab = (name: "Collateral" | "Borrowable") => section.getByRole("tab", { name })
  return { ...view, section, tab }
}

const underlined = (element: Element) => element.className.split(/\s+/).includes("border-brand")

beforeEach(desktopWindow)
afterEach(() => {
  cleanup()
  window.history.replaceState(null, "", "/")
})

// /borrow?tab=borrowable opened every desktop Spoke on Collateral, whatever the link said; the phone switch
// followed the address. Every Spoke opens on the address's tab.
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
    // The phone name and the wider screens' name are both in the row, each shown at its own width.
    expect(section.getAllByText("WETH / USDC").length).toBeGreaterThan(0)
  })
})

// A Spoke's Collateral / Borrowable tabs switched only that Spoke: they are the page's one switch.
describe("Borrow's Collateral / Borrowable tabs switch the whole page", () => {
  it("shows Borrowable on every Spoke once one Spoke's tab is picked, and puts it in the address", () => {
    window.history.replaceState(null, "", "/borrow")
    const other = "0xabcdef0000000000000000000000000000000002"
    const twoSpokes = [
      {
        ...groups[0]!,
        spokes: [
          groups[0]!.spokes[0]!,
          { spoke: { id: other, label: "Uniswap v3 Stable LPs" }, rows: [{ ...pool, id: "dai-usdc-uniswap-v3-ethereum", name: "DAI / USDC", spoke: other }] },
        ],
      },
    ] as unknown as DexGroup[]
    const view = render(
      asViewer(
        <CollateralPoolsTable groups={twoSpokes} borrowAssetsBySpoke={{}} onViewMarket={vi.fn()} onUseAsCollateral={vi.fn()} onBorrowAsset={vi.fn()} />,
        true,
      ),
    )
    const [first, second] = view.getAllByTestId("borrow-spoke-section").map((section) => within(section))
    fireEvent.click(first!.getByRole("tab", { name: "Borrowable" }))
    for (const section of [first!, second!]) {
      expect(underlined(section.getByRole("tab", { name: "Borrowable" }))).toBe(true)
      expect(section.getByText("No assets match your filter.")).toBeInTheDocument()
    }
    expect(second!.queryByText("DAI / USDC")).toBeNull()
    expect(window.location.search).toBe("?tab=borrowable")
  })
})

// A collateral row's premium was its share of the borrow rate ("Premium: 0.20%" for 20 bps, "Premium 50%"): it reads as
// one "+X%", the APY it adds to a borrow of the asset a Borrow from the pool opens with.
describe("Borrow's collateral rows read their premium as the APY it adds", () => {
  it("reads Premium +X% on the first Spoke asset the pool lends, never a range or the Premium N% scale", () => {
    window.history.replaceState(null, "", "/borrow")
    const assets = [
      { id: "weth", spokeId: SPOKE, symbol: "WETH", borrowApr: 2, riskPremiumRange: null },
      { id: "usdc", spokeId: SPOKE, symbol: "USDC", borrowApr: 4, riskPremiumRange: null },
    ] as unknown as BorrowableAsset[]
    const lending = { ...pool, riskPremiumBps: 2_500, borrowableTokens: [{ symbol: "USDC" }] } as unknown as BorrowPoolRow
    const view = render(
      asViewer(
        <CollateralPoolsTable
          groups={[{ ...groups[0]!, spokes: [{ spoke: groups[0]!.spokes[0]!.spoke, rows: [lending] }] }] as unknown as DexGroup[]}
          borrowAssetsBySpoke={{ [SPOKE]: assets }}
          onViewMarket={vi.fn()}
          onUseAsCollateral={vi.fn()}
          onBorrowAsset={vi.fn()}
        />,
        true,
      ),
    )
    const section = within(view.getByTestId("borrow-spoke-section"))
    const label = collateralPremiumLabel(2_500, 4)!
    expect(label.replace(/[\u2066-\u2069]/g, "")).toMatch(/^\+\d+\.\d{2}%$/)
    // Named on the hover: "Premium +0.82%", the APY the premium adds, never "Premium 25%".
    expect(section.getAllByText(`Premium ${label}`).length).toBeGreaterThan(0)
    expect(section.queryByText(/–/)).toBeNull()
    expect(section.queryByText(/Premium \d/)).toBeNull()
  })

  it("shows no premium figure for a Spoke with no borrow rate read", () => {
    window.history.replaceState(null, "", "/borrow")
    const { section } = renderTable()
    expect(section.queryByText(/^\+/)).toBeNull()
    expect(section.queryByText(/Premium/)).toBeNull()
  })
})
