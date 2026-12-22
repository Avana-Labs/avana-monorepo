import { cleanup, fireEvent, render, within } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: router.push, replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/lend",
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (text: string) => text }) }))

import type { LendAssetRow } from "@/app/lib/data/lend-rows"
import { ActionIcon } from "@/app/components/action-icon"
import { asViewer } from "@/app/components/__tests__/wallet-viewer-test-utils"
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

function renderTable(connected = true) {
  const view = render(asViewer(<LendAssetSpokes groups={[{ title: "Stablecoins", rows: [usdc] }]} onDeposit={vi.fn()} />, connected))
  const table = view.container.querySelector("table")
  if (!table) throw new Error("no table")
  return { ...view, table }
}

// M1 (3 Dec 2026): on a phone the table cut its third column mid-number ("71.45M") under scroll arrows.
describe("Lend table on phones", () => {
  // C42 (7 Dec 2026): a phone row is # · asset · one figure its header's menu picks, APY first (SM-16).
  it("shows one phone figure a header menu picks, APY first", () => {
    const { table } = renderTable()
    const cells = [...table.querySelectorAll("tbody tr:first-child td")]
    expect(cells).toHaveLength(8)
    const apy = cells[3]
    expect(classesOf(apy)).toContain("max-sm:text-right")
    const phone = () => apy?.querySelector("[data-testid=phone-figure-value]")
    expect(classesOf(phone())).toContain("sm:hidden")
    expect(phone()?.textContent).toBe("4.58%")
    const menu = table.querySelector("thead th:nth-child(4) [data-testid=phone-figure-menu]")!
    openPickerMenu(menu)
    expect(pickerMenuLabels()).toEqual([
      "APY",
      "Total Deposits",
      "Available",
      "Utilization",
    ])
    pickFromMenu(menu, "Total Deposits")
    expect(phone()?.textContent).toBe("$113.9M")
    pickFromMenu(menu, "Available")
    expect(phone()?.textContent).toBe("$50.0M")
  })

  it("hides every other column below the breakpoint it fits from, header and cells alike", () => {
    const { table } = renderTable()
    const cells = [...table.querySelectorAll("tbody tr:first-child td")]
    const headers = [...table.querySelectorAll("thead th")]
    const expected = [null, null, "max-xl:hidden", null, "max-sm:hidden", "max-lg:hidden", "max-lg:hidden", "max-md:hidden"]
    expected.forEach((hidden, index) => {
      for (const cell of [cells[index], headers[index]]) {
        if (hidden) expect(classesOf(cell)).toContain(hidden)
        else expect(classesOf(cell).some((name) => name.endsWith(":hidden"))).toBe(false)
      }
    })
    expect(Object.values(LEND_TABLE_LAYOUT.cell)).toEqual(expected.map((hidden) => hidden ?? ""))
  })


  it("still opens the market's page from the row", () => {
    router.push.mockClear()
    const { table } = renderTable()
    const apy = table.querySelectorAll("tbody tr:first-child td")[2]
    if (apy) fireEvent.click(apy)
    expect(router.push).toHaveBeenCalledWith("/lend/markets/usdc", expect.anything())
  })
})

// The list tables' row buttons read as one split button: the action's icon, then its label.
// Josue (22 Dec 2026): a guest's table has no Wallet balance column; the rest share its room.
describe("Lend table without a wallet", () => {
  it("drops the Wallet balance column, header and cells, and spans the rest", () => {
    const { table } = renderTable(false)
    expect(table.querySelector("thead")!.textContent).not.toContain("Wallet balance")
    expect(table.querySelectorAll("thead th")).toHaveLength(7)
    expect(table.querySelectorAll("tbody tr:first-child td")).toHaveLength(7)
    expect(table.querySelectorAll("colgroup col")).toHaveLength(7)
  })
})

describe("Lend table's row button", () => {
  it("ends the row on Deposit, its deposit icon first, named Deposit alone", () => {
    const { table } = renderTable()
    const button = within(table).getByRole("button", { name: "Deposit" })
    expect(button.textContent).toBe("Deposit")
    expect(button.querySelector("[data-row-action]")?.firstElementChild?.tagName.toLowerCase()).toBe("svg")
    const deposit = render(<ActionIcon label="deposit" className="size-3.5 shrink-0" />).container.innerHTML
    expect(button.querySelector("svg")?.outerHTML).toBe(deposit)
  })
})
