import { cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { BorrowPoolRow, DexGroup } from "@/app/lib/borrow-market-rows"
import { formatLtvPct } from "@/app/lib/borrow-market-rows"
import { ActionIcon } from "@/app/components/action-icon"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
import { COLLATERAL_TABLE_LAYOUT, CollateralPoolsTable } from "../collateral-pools-table"

afterEach(() => cleanup())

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

const classesOf = (element: Element | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/)

function renderTable(onViewMarket = vi.fn(), shown: DexGroup[] = groups, connected = true) {
  const view = render(
    asViewer(
      <CollateralPoolsTable
        groups={shown}
        borrowAssetsBySpoke={{}}
        onViewMarket={onViewMarket}
        onUseAsCollateral={vi.fn()}
        onBorrowAsset={vi.fn()}
      />,
      connected,
    ),
  )
  const table = view.container.querySelector("table")
  if (!table) throw new Error("no table")
  return { ...view, table }
}

// M1 (3 Dec 2026): on a phone the Collateral table cut "$65.8M" and its "Fee APR (24h)" header mid-word. C41 (7 Dec
// 2026): a phone row is # · pair · one figure, picked in the header's menu; Total Pledged first, Utilization one pick away.
describe("Collateral table on phones", () => {
  it("shows one figure a header menu picks, Total Pledged first, and the fee APY from sm", () => {
    const { table } = renderTable()
    const cells = [...table.querySelectorAll("tbody tr:first-child td")]
    expect(cells).toHaveLength(8)
    const phone = () => cells[3]?.querySelector("[data-testid=phone-figure-value]")
    expect(phone()).toHaveClass("sm:hidden")
    expect(phone()?.textContent).toContain("65.8")
    expect(classesOf(cells[3])).toContain("max-sm:text-right")
    const menu = table.querySelector("thead th:nth-child(4) [data-testid=phone-figure-menu]")!
    openPickerMenu(menu)
    expect(pickerMenuLabels()).toEqual([
      "Total Pledged",
      "Fee APY",
      "Max LTV",
      "Utilization",
    ])
    // A long heading ("Gebühren-APY") keeps its width over the asset's free header instead of an ellipsis.
    expect(menu).toHaveClass("shrink-0", "max-w-44")
    expect(menu.parentElement).toHaveClass("z-[3]", "justify-end")
    pickFromMenu(menu, "Max LTV")
    expect(phone()?.textContent).toBe(formatLtvPct(78))
    pickFromMenu(menu, "Utilization")
    expect(phone()?.querySelector("[role=img]")?.getAttribute("aria-label")).toMatch(/^Utilization /)
  })

  // S7-20: a test network's figures carry no "Preview" word.
  it("never says Preview, on a test network's row either", () => {
    const fixtureGroups = [
      { ...groups[0], spokes: [{ ...groups[0]!.spokes[0], rows: [{ ...pool, fixture: true }] }] },
    ] as unknown as DexGroup[]
    const { table } = renderTable(vi.fn(), fixtureGroups)
    pickFromMenu(table.querySelector("thead th:nth-child(4) [data-testid=phone-figure-menu]")!, "Fee APY")
    expect(table.textContent).not.toMatch(/preview/i)
  })

  it("captions no zero premium alone: a row without a fee tier has no caption; a tiered row flips to it on hover", () => {
    const zero = { ...pool, feeTier: undefined, riskPremiumBps: 0 } as unknown as BorrowPoolRow
    const zeroGroups = [{ ...groups[0], spokes: [{ ...groups[0].spokes[0], rows: [zero] }] }] as unknown as DexGroup[]
    expect(renderTable(vi.fn(), zeroGroups).table.textContent).not.toContain("Premium")
    cleanup()
    const zeroTier = [{ ...groups[0], spokes: [{ ...groups[0].spokes[0], rows: [{ ...zero, feeTier: "0.30%" }] }] }]
    const tiered = renderTable(vi.fn(), zeroTier as unknown as DexGroup[]).table.textContent
    // Every tiered row flips on hover, as Earn's rows do (Josue, 22 Dec), a zero premium included.
    expect(tiered).toContain("0.30%")
    expect(tiered).toContain("Premium: 0.00%")
    cleanup()
    const paid = [{ ...groups[0], spokes: [{ ...groups[0].spokes[0], rows: [{ ...zero, riskPremiumBps: 20 }] }] }]
    expect(renderTable(vi.fn(), paid as unknown as DexGroup[]).table.textContent).toContain("Premium: 0.20%")
  })

  it("hides Total Pledged, Max LTV, Utilization and the action below the width each fits from; # stays", () => {
    const { table } = renderTable()
    const cells = [...table.querySelectorAll("tbody tr:first-child td")]
    const headers = [...table.querySelectorAll("thead th")]
    const hiddenBelow = [null, null, "max-xl:hidden", null, "max-lg:hidden", "max-sm:hidden", "max-lg:hidden", "max-md:hidden"]
    hiddenBelow.forEach((hidden, index) => {
      for (const cell of [cells[index], headers[index]]) {
        if (hidden) expect(classesOf(cell)).toContain(hidden)
        else expect(classesOf(cell).some((name) => name.endsWith(":hidden"))).toBe(false)
      }
    })
    expect(Object.values(COLLATERAL_TABLE_LAYOUT.cell)).toEqual(hiddenBelow.map((hidden) => hidden ?? ""))
  })

  it("still opens the market from the row, where its Pledge action is", () => {
    const onViewMarket = vi.fn()
    const { table } = renderTable(onViewMarket)
    const apr = table.querySelectorAll("tbody tr:first-child td")[2]
    if (apr) fireEvent.click(apr)
    expect(onViewMarket).toHaveBeenCalledWith(pool)
  })
})

// The list tables' row buttons read as one split button: the action's icon, then its label.
// Josue (22 Dec 2026): a guest's table has no Wallet balance column; the rest share its room.
describe("Collateral table without a wallet", () => {
  it("drops the Wallet balance column, header and cells, and spans the rest", () => {
    const { table } = renderTable(vi.fn(), groups, false)
    expect(table.querySelector("thead")!.textContent).not.toContain("Wallet balance")
    expect(table.querySelectorAll("thead th")).toHaveLength(7)
    expect(table.querySelectorAll("tbody tr:first-child td")).toHaveLength(7)
    expect(table.querySelectorAll("colgroup col")).toHaveLength(7)
  })
})

describe("Collateral table's row button", () => {
  it("ends the row on Pledge, its pledge icon first, named Pledge alone", () => {
    const { table } = renderTable()
    const button = within(table).getByRole("button", { name: "Pledge" })
    expect(button.textContent).toBe("Pledge")
    expect(button.querySelector("[data-row-action]")?.firstElementChild?.tagName.toLowerCase()).toBe("svg")
    const pledge = render(<ActionIcon label="pledge" className="size-3.5 shrink-0" />).container.innerHTML
    expect(button.querySelector("svg")?.outerHTML).toBe(pledge)
  })
})
