import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DetailTransactionTable } from "@/app/components/detail-transaction-table/DetailTransactionTable"
import { BORROW_POOL_KIND_CONFIG, LEND_KIND_CONFIG } from "@/app/components/detail-transaction-table/kind-configs"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { resetCanonicalPrices, setCanonicalPrices } from "@/app/lib/prices/canonical"

function makeRows(count: number): DetailTransactionRow[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `tx-${i}`,
    at: new Date(Date.now() - i * 1000).toISOString(),
    kind: "supply",
    amountLabel: `$${i}`,
    tokenAmountLabel: String(i),
    tokenSymbol: "USDC",
    txHashShort: `0x${i}`,
    walletLabel: `0x${i}…${i}`,
  }))
}

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
    language: "EN",
  }),
}))

describe("DetailTransactionTable", () => {
  beforeEach(() => setCanonicalPrices({ USDC: 1, GHO: 1 }))
  afterEach(() => {
    cleanup()
    resetCanonicalPrices()
  })

  it("renders title without filter pills", () => {
    render(<DetailTransactionTable transactions={[]} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} />)
    expect(screen.getByRole("heading", { name: "Activity History" })).toBeInTheDocument()
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument()
  })

  it("renders For (crypto) and USD (fiat) in separate columns", () => {
    render(
      <DetailTransactionTable
        transactions={[
          {
            id: "1",
            at: new Date().toISOString(),
            kind: "supply",
            amountLabel: "$1.2K",
            tokenAmountLabel: "1,200",
            tokenSymbol: "USDC",
            txHashShort: "0xabc",
            walletLabel: "0x1234…5678",
          },
        ]}
        kindConfig={LEND_KIND_CONFIG}
        context={{ assetSymbol: "USDC" }}
      />,
    )
    expect(screen.getByText("For")).toBeInTheDocument()
    expect(screen.getByText("USD")).toBeInTheDocument()
    expect(screen.getByText("1,200.00 USDC")).toBeInTheDocument()
    expect(screen.getByText("$1.2K")).toBeInTheDocument()
    expect(screen.getAllByRole("img", { name: "USDC" }).length).toBeGreaterThanOrEqual(1)
  })

  it("renders split pool token columns with icons", () => {
    render(
      <DetailTransactionTable
        preset="pool"
        transactions={[
          {
            id: "1",
            at: new Date().toISOString(),
            kind: "supply",
            amountLabel: "$48.53K",
            token0AmountLabel: "10.1831",
            token1AmountLabel: "24,271.21",
            tokenSymbol: "WETH",
            tokenSymbolSecondary: "USDT",
            txHashShort: "0xabc",
            walletLabel: "0x1234…5678",
          },
        ]}
        kindConfig={BORROW_POOL_KIND_CONFIG}
        context={{ token0Symbol: "WETH", token1Symbol: "USDT" }}
      />,
    )
    expect(screen.getByText("WETH")).toBeInTheDocument()
    expect(screen.getByText("USDT")).toBeInTheDocument()
    expect(screen.getByText("10.1831")).toBeInTheDocument()
    expect(screen.getByText("24,271.21")).toBeInTheDocument()
    expect(screen.getAllByRole("img", { name: "WETH" }).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByRole("img", { name: "USDT" }).length).toBeGreaterThanOrEqual(1)
  })

  it("shows empty state when no rows", () => {
    render(<DetailTransactionTable transactions={[]} kindConfig={LEND_KIND_CONFIG} />)
    expect(screen.getByText("No transactions yet")).toBeInTheDocument()
  })

  it("shows no pager when 10 or fewer rows", () => {
    render(<DetailTransactionTable transactions={makeRows(10)} kindConfig={LEND_KIND_CONFIG} />)
    expect(screen.queryByLabelText("Transactions pagination")).not.toBeInTheDocument()
    expect(screen.getAllByRole("row")).toHaveLength(10 + 1) // + header row
  })

  it("paginates to 10 rows per page and navigates with the buttons", () => {
    render(<DetailTransactionTable transactions={makeRows(23)} kindConfig={LEND_KIND_CONFIG} />)

    // Page 1: first 10 rows.
    expect(screen.getByLabelText("Transactions pagination")).toBeInTheDocument()
    expect(screen.getByText("0.00 USDC")).toBeInTheDocument()
    expect(screen.queryByText("10.00 USDC")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Previous page")).toBeDisabled()

    // Page 2.
    fireEvent.click(screen.getByLabelText("Next page"))
    expect(screen.getByText("10.00 USDC")).toBeInTheDocument()
    expect(screen.queryByText("0.00 USDC")).not.toBeInTheDocument()
    expect(screen.getByLabelText("Previous page")).not.toBeDisabled()

    // Page 3: last 3 rows, Next disabled.
    fireEvent.click(screen.getByLabelText("Next page"))
    expect(screen.getByText("22.00 USDC")).toBeInTheDocument()
    expect(screen.getByLabelText("Next page")).toBeDisabled()

    // Back to page 2.
    fireEvent.click(screen.getByLabelText("Previous page"))
    expect(screen.getByText("10.00 USDC")).toBeInTheDocument()
  })
})

/** The classes of an element, as a list. */
const classesOf = (element: Element | null | undefined) => element?.getAttribute("class")?.split(" ") ?? []
/** An element's hiding classes ("max-sm:hidden", "lg:max-xl:hidden"), sorted. */
const hiddenOf = (element: Element) => classesOf(element).filter((name) => /(^|:)hidden$/.test(name)).sort()
/** A `<col>`'s width at a tier prefix ("" for the base, "max-sm:", "sm:max-md:", "lg:max-xl:"); 0 when it has none. */
const widthOf = (col: Element, prefix: string) => {
  const match = classesOf(col).find((name) => name.startsWith(`${prefix}w-[`))
  return match ? Number(match.slice(prefix.length + 3, -2)) : 0
}

const walletRow: DetailTransactionRow = {
  id: "tx-1",
  at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  kind: "supply",
  amountLabel: "$1.2K",
  tokenAmountLabel: "1,200",
  tokenSymbol: "USDC",
  txHashShort: "0xabc",
  walletLabel: "0x1234…5678",
}

describe("DetailTransactionTable on phones and narrow columns (M23)", () => {
  beforeEach(() => setCanonicalPrices({ USDC: 1, WETH: 3000, USDT: 1 }))
  afterEach(() => {
    cleanup()
    resetCanonicalPrices()
  })

  it("fits a phone: the type and the value, with the time and the wallet as muted lines under them", () => {
    // QA, 3 Dec 2026: at 390px the 640px-wide Activity History scrolled sideways.
    render(<DetailTransactionTable transactions={[walletRow]} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} />)
    const region = screen.getByRole("region", { name: "Activity History" })
    const table = region.querySelector("table")!
    expect(region.className).not.toMatch(/overflow-x-auto/)
    expect(region.hasAttribute("tabindex")).toBe(false)
    expect(table.className).not.toMatch(/min-w-/)

    const [header, row] = screen.getAllByRole("row")
    const [, , typeHeader, , usdHeader] = Array.from(header!.children)
    const [index, time, type, forCell, usd, wallet] = Array.from(row!.children)
    // Phones keep the type and the value; the #, Time, For and Wallet columns are hidden there.
    for (const cell of [time, forCell, wallet]) expect(classesOf(cell)).toContain("max-sm:hidden")
    expect(hiddenOf(index!)).toEqual(["lg:max-xl:hidden", "max-md:hidden"])
    expect(hiddenOf(type!)).toEqual([])
    expect(hiddenOf(usd!)).toEqual([])
    expect(classesOf(usd)).toEqual(expect.arrayContaining(["max-sm:text-right", "max-sm:pr-4"]))

    // The time under the type and the wallet under the value: 12px muted lines, on phones only.
    const timeLine = type!.lastElementChild!
    const walletLine = usd!.lastElementChild!
    for (const line of [timeLine, walletLine]) {
      expect(classesOf(line)).toEqual(expect.arrayContaining(["text-xs", "text-muted-foreground", "tabular-nums", "sm:hidden"]))
    }
    expect(timeLine.textContent).toBe(time!.textContent)
    expect(walletLine.textContent).toBe("0x1234…5678")
    expect(wallet!.textContent).toBe("0x1234…5678")
    // The value is the figure a phone row ends with: right-aligned and in the foreground there.
    expect(classesOf(screen.getByText("$1.2K"))).toContain("max-sm:text-foreground")
    expect(classesOf(screen.getByText("$1.2K").parentElement)).toContain("max-sm:justify-end")

    // The header names the sub-lines where they show, and ends the strip at the value on phones.
    expect(typeHeader!.textContent).toBe("Type · Time")
    expect(usdHeader!.textContent).toBe("USD · Wallet")
    expect(classesOf(typeHeader!.lastElementChild)).toEqual(["sm:hidden"])
    expect(classesOf(usdHeader)).toEqual(expect.arrayContaining(["max-sm:rounded-r-lg", "max-sm:text-right"]))
    expect(classesOf(typeHeader)).toContain("max-sm:rounded-l-lg")
  })

  it("shows only whole columns: the # where every column fits (md, xl), the rest from sm", () => {
    render(<DetailTransactionTable transactions={[walletRow]} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} />)
    const table = screen.getByRole("region", { name: "Activity History" }).querySelector("table")!
    const cols = Array.from(table.querySelectorAll("col"))
    const [header, row] = screen.getAllByRole("row")
    const headers = Array.from(header!.children)
    const cells = Array.from(row!.children)
    expect(cols).toHaveLength(6)
    // Each column hides with its <col>, so the widths left map to the columns left.
    cols.forEach((col, index) => {
      expect(hiddenOf(headers[index]!)).toEqual(hiddenOf(col))
      expect(hiddenOf(cells[index]!)).toEqual(hiddenOf(col))
    })
    const [, time, type, forCol, usd, wallet] = cols
    expect(widthOf(type!, "max-sm:") + widthOf(usd!, "max-sm:")).toBe(100)
    for (const tier of ["sm:max-md:", "lg:max-xl:"]) {
      const width = (col: Element) => widthOf(col, tier) || widthOf(col, "")
      expect(width(time!) + width(type!) + width(forCol!) + width(usd!) + width(wallet!)).toBe(100)
    }
    // md and xl: the table's own widths beside the 48px #.
    expect([time, type, forCol, usd, wallet].reduce((sum, col) => sum + widthOf(col!, ""), 0)).toBe(92)
    // At sm and lg the Time column starts the row (the # is hidden there).
    expect(classesOf(headers[1])).toEqual(expect.arrayContaining(["sm:max-md:rounded-l-lg", "lg:max-xl:rounded-l-lg"]))
  })

  it("keeps a pool's token columns from sm and its wallet where every column fits, under the value elsewhere", () => {
    render(
      <DetailTransactionTable
        preset="pool"
        transactions={[
          {
            ...walletRow,
            amountLabel: "$48.53K",
            tokenAmountLabel: undefined,
            token0AmountLabel: "10.1831",
            token1AmountLabel: "24,271.21",
            tokenSymbol: "WETH",
            tokenSymbolSecondary: "USDT",
          },
        ]}
        kindConfig={BORROW_POOL_KIND_CONFIG}
        context={{ token0Symbol: "WETH", token1Symbol: "USDT" }}
      />,
    )
    const table = screen.getByRole("region", { name: "Activity History" }).querySelector("table")!
    const cols = Array.from(table.querySelectorAll("col"))
    const [header, row] = screen.getAllByRole("row")
    const headers = Array.from(header!.children)
    const cells = Array.from(row!.children)
    expect(headers.map((th) => th.textContent)).toEqual(["#", "Time", "Type · Time", "USD · Wallet", "WETH", "USDT", "Wallet"])
    cols.forEach((col, index) => {
      expect(hiddenOf(headers[index]!)).toEqual(hiddenOf(col))
      expect(hiddenOf(cells[index]!)).toEqual(hiddenOf(col))
    })
    const [, time, type, usd, token0, token1, wallet] = cols
    expect(hiddenOf(wallet!)).toEqual(["lg:max-xl:hidden", "max-md:hidden"])
    expect(widthOf(type!, "max-sm:") + widthOf(usd!, "max-sm:")).toBe(100)
    for (const tier of ["sm:max-md:", "lg:max-xl:"]) {
      expect([time, type, usd, token0, token1].reduce((sum, col) => sum + widthOf(col!, tier), 0)).toBe(100)
    }
    expect([time, type, usd, token0, token1, wallet].reduce((sum, col) => sum + widthOf(col!, ""), 0)).toBe(92)
    // The wallet is the value's sub-line wherever its column is hidden (phones, sm, lg), and the header says so there.
    const walletLine = cells[3]!.lastElementChild!
    expect(walletLine.textContent).toBe("0x1234…5678")
    expect(classesOf(walletLine)).toEqual(expect.arrayContaining(["md:max-lg:hidden", "xl:hidden"]))
    expect(classesOf(walletLine)).not.toContain("sm:hidden")
    expect(classesOf(headers[3]!.lastElementChild)).toEqual(["md:max-lg:hidden", "xl:hidden"])
    // USDT ends the row at sm and lg.
    expect(classesOf(headers[5])).toEqual(expect.arrayContaining(["sm:max-md:rounded-r-lg", "lg:max-xl:rounded-r-lg"]))
  })
})
