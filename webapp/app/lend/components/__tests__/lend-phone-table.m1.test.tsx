import { cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: router.push, replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/lend",
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { LendAssetRow } from "@/app/lib/data/lend-rows"
import { ActionIcon } from "@/app/components/action-icon"
import { LEND_TABLE_LAYOUT, LendAssetSpokes } from "../lend-asset-spokes"

afterEach(() => cleanup())

const usdc: LendAssetRow = {
  symbol: "USDC",
  name: "USD Coin",
  apy: "4.58%",
  apyValue: 4.58,
  unitPriceUsd: 1,
  totalDepositsPrimary: "113.95M",
  totalDepositsSecondary: "$113.9M",
  totalDepositsValue: 113_900_000,
  availableLiquidityPrimary: "50.00M",
  availableLiquiditySecondary: "$50.0M",
  availableLiquidityValue: 50_000_000,
  hub: "0x00000000000000000000000000000000000000e1",
  hubLabel: "Avana Ethereum Hub",
  market: "usdc",
  chainId: 1,
}

const classesOf = (element: Element | null | undefined) => (element?.getAttribute("class") ?? "").split(/\s+/)

function renderTable() {
  const view = render(<LendAssetSpokes groups={[{ title: "Stablecoins", rows: [usdc] }]} onDeposit={vi.fn()} />)
  const table = view.container.querySelector("table")
  if (!table) throw new Error("no table")
  return { ...view, table }
}

// M1 (3 Dec 2026): on a phone the table cut its third column mid-number ("71.45M") under scroll arrows.
describe("Lend table on phones", () => {
  it("keeps the asset and the APY, with the total deposits as the APY's sub-line", () => {
    const { table } = renderTable()
    const cells = [...table.querySelectorAll("tbody tr:first-child td")]
    expect(cells).toHaveLength(7)
    const apy = cells[2]
    expect(classesOf(apy)).toContain("max-sm:text-right")
    const subline = apy?.querySelector("div")
    expect(subline?.textContent).toBe("$113.9M")
    expect(classesOf(subline)).toEqual(expect.arrayContaining(["sm:hidden", "text-xs", "text-muted-foreground", "tabular-nums"]))
    expect(apy?.textContent).toBe("4.58%$113.9M")
  })

  it("hides every other column below the breakpoint it fits from, header and cells alike", () => {
    const { table } = renderTable()
    const cells = [...table.querySelectorAll("tbody tr:first-child td")]
    const headers = [...table.querySelectorAll("thead th")]
    const expected = ["max-xl:hidden", null, null, "max-sm:hidden", "max-lg:hidden", "max-lg:hidden", "max-md:hidden"]
    expected.forEach((hidden, index) => {
      for (const cell of [cells[index], headers[index]]) {
        if (hidden) expect(classesOf(cell)).toContain(hidden)
        else expect(classesOf(cell).some((name) => name.endsWith(":hidden"))).toBe(false)
      }
    })
    expect(Object.values(LEND_TABLE_LAYOUT.cell)).toEqual(expected.map((hidden) => hidden ?? ""))
  })

  it("labels the phone figure with both figures' labels, each sorting its own column", () => {
    const { table } = renderTable()
    const header = table.querySelectorAll("thead th")[2]
    const phone = header?.querySelector("[data-phone-header]")
    expect(phone?.textContent).toBe("APY·Total Deposits")
    expect(classesOf(phone)).toContain("sm:hidden")
    // Sorting by Total Deposits from the phone header moves its arrow there.
    const sortByDeposits = within(phone as HTMLElement).getByRole("button", { name: "Total Deposits" })
    fireEvent.click(sortByDeposits)
    expect(table.querySelectorAll("thead th")[2]?.querySelector("[data-phone-header]")?.textContent).toBe(
      "APY·Total Deposits↓",
    )
  })

  it("still opens the market's page from the row", () => {
    router.push.mockClear()
    const { table } = renderTable()
    const apy = table.querySelectorAll("tbody tr:first-child td")[2]
    if (apy) fireEvent.click(apy)
    expect(router.push).toHaveBeenCalledWith("/lend/markets/usdc", expect.anything())
  })
})

// The list tables' row buttons read as one split button: the label, a thin divider, then the action's icon.
describe("Lend table's row button", () => {
  it("ends the row on Deposit, then a divider and the deposit icon, named Deposit alone", () => {
    const { table } = renderTable()
    const button = within(table).getByRole("button", { name: "Deposit" })
    expect(button.textContent).toBe("Deposit")
    expect(button.querySelector("[data-row-action-divider]")?.getAttribute("aria-hidden")).toBe("true")
    const deposit = render(<ActionIcon label="deposit" className="size-3.5 shrink-0" />).container.innerHTML
    expect(button.querySelector("svg")?.outerHTML).toBe(deposit)
  })
})
