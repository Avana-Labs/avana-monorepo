import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DetailTransactionTable } from "@/app/components/detail-transaction-table/DetailTransactionTable"
import { openPickerMenu, pickerMenuLabels, pickFromMenu } from "@/app/components/__tests__/picker-menu-test-utils"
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
    expect(screen.getByRole("columnheader", { name: "For" })).toBeInTheDocument()
    // The USD column and the phone figure column (C49), which shows USD first.
    expect(screen.getAllByRole("columnheader", { name: "USD" })).toHaveLength(2)
    expect(screen.getByText("1,200.00 USDC")).toBeInTheDocument()
    // The USD column's figure, and the phone figure column's (C49), which shows the value first.
    expect(screen.getAllByText("$1.20K")).toHaveLength(2)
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

  // C49 (Josue 7 Dec 2026): a phone row is #, the type and one figure its header's menu picks, as the list tables.
  it("fits a phone: #, the type and one figure its header's menu picks (the value first)", () => {
    // QA, 3 Dec 2026: at 390px the 640px-wide Activity History scrolled sideways.
    render(<DetailTransactionTable transactions={[walletRow]} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} />)
    const region = screen.getByRole("region", { name: "Activity History" })
    const table = region.querySelector("table")!
    expect(region.className).not.toMatch(/overflow-x-auto/)
    expect(region.hasAttribute("tabindex")).toBe(false)
    expect(table.className).not.toMatch(/min-w-/)

    const [header, row] = screen.getAllByRole("row")
    const [indexHeader, , typeHeader, phoneHeader] = Array.from(header!.children)
    const [index, time, type, phone, forCell, usd, wallet] = Array.from(row!.children)
    // Phones keep the #, the type and the phone figure; the Time, For, USD and Wallet columns are hidden there.
    for (const cell of [time, forCell, usd, wallet]) expect(classesOf(cell)).toContain("max-sm:hidden")
    expect(hiddenOf(index!)).toEqual(["lg:max-xl:hidden", "sm:max-md:hidden"])
    expect(hiddenOf(indexHeader!)).toEqual(["lg:max-xl:hidden", "sm:max-md:hidden"])
    expect(hiddenOf(type!)).toEqual([])
    expect(type!.children).toHaveLength(1)
    expect(typeHeader!.textContent).toBe("Type")
    expect(hiddenOf(phone!)).toEqual(["sm:hidden"])
    expect(classesOf(phoneHeader)).toEqual(expect.arrayContaining(["sm:hidden", "max-sm:rounded-r-lg", "text-right"]))

    // The value first, right-aligned; the menu switches every row to the time, the amount or the wallet.
    expect(phone!.textContent).toBe("$1.20K")
    const trigger = phoneHeader!.querySelector("[data-testid=phone-figure-menu]")!
    expect(trigger.textContent).toBe("USD")
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["USD", "Time", "For", "Wallet"])
    pickFromMenu(trigger, "Wallet")
    expect(screen.getAllByRole("row")[1]!.children[3]!.textContent).toBe(wallet!.textContent)
    expect(wallet!.textContent).toBe("0x1234…5678")
    pickFromMenu(trigger, "Time")
    expect(screen.getAllByRole("row")[1]!.children[3]!.textContent).toBe(time!.textContent)
  })

  it("shows only whole columns: the # on phones and where every column fits (md, xl), the rest from sm", () => {
    render(<DetailTransactionTable transactions={[walletRow]} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} />)
    const table = screen.getByRole("region", { name: "Activity History" }).querySelector("table")!
    const cols = Array.from(table.querySelectorAll("col"))
    const [header, row] = screen.getAllByRole("row")
    const headers = Array.from(header!.children)
    const cells = Array.from(row!.children)
    expect(cols).toHaveLength(7)
    // Each column hides with its <col>, so the widths left map to the columns left.
    cols.forEach((col, index) => {
      expect(hiddenOf(headers[index]!)).toEqual(hiddenOf(col))
      expect(hiddenOf(cells[index]!)).toEqual(hiddenOf(col))
    })
    const [indexCol, time, type, phone, forCol, usd, wallet] = cols
    // Phones: the 28px #, the type, then the figure's half.
    expect(classesOf(indexCol)).toEqual(expect.arrayContaining(["w-7", "md:w-12"]))
    expect(classesOf(type)).toContain("max-sm:w-auto")
    expect(classesOf(phone)).toEqual(expect.arrayContaining(["w-[50%]", "sm:hidden"]))
    for (const tier of ["sm:max-md:", "lg:max-xl:"]) {
      const width = (col: Element) => widthOf(col, tier) || widthOf(col, "")
      expect(width(time!) + width(type!) + width(forCol!) + width(usd!) + width(wallet!)).toBe(100)
    }
    // md and xl: the table's own widths beside the 48px #.
    expect([time, type, forCol, usd, wallet].reduce((sum, col) => sum + widthOf(col!, ""), 0)).toBe(92)
    // At sm and lg the Time column starts the row (the # is hidden there).
    expect(classesOf(headers[1])).toEqual(expect.arrayContaining(["sm:max-md:rounded-l-lg", "lg:max-xl:rounded-l-lg"]))
  })

  it("keeps a pool's token columns from sm and its wallet where every column fits, under the value at sm and lg", () => {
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
    expect(headers.map((th) => th.textContent)).toEqual(["#", "Time", "Type", "USD", "USD · Wallet", "WETH", "USDT", "Wallet"])
    cols.forEach((col, index) => {
      expect(hiddenOf(headers[index]!)).toEqual(hiddenOf(col))
      expect(hiddenOf(cells[index]!)).toEqual(hiddenOf(col))
    })
    const [, time, type, , usd, token0, token1, wallet] = cols
    expect(hiddenOf(wallet!)).toEqual(["lg:max-xl:hidden", "max-md:hidden"])
    for (const tier of ["sm:max-md:", "lg:max-xl:"]) {
      expect([time, type, usd, token0, token1].reduce((sum, col) => sum + widthOf(col!, tier), 0)).toBe(100)
    }
    expect([time, type, usd, token0, token1, wallet].reduce((sum, col) => sum + widthOf(col!, ""), 0)).toBe(92)
    // The wallet is the value's sub-line at sm and lg, where its column is hidden, and the header says so there.
    const walletLine = cells[4]!.lastElementChild!
    expect(walletLine.textContent).toBe("0x1234…5678")
    expect(classesOf(walletLine)).toEqual(expect.arrayContaining(["max-sm:hidden", "md:max-lg:hidden", "xl:hidden"]))
    expect(classesOf(headers[4]!.lastElementChild)).toEqual(["max-sm:hidden", "md:max-lg:hidden", "xl:hidden"])
    // USDT ends the row at sm and lg.
    expect(classesOf(headers[6])).toEqual(expect.arrayContaining(["sm:max-md:rounded-r-lg", "lg:max-xl:rounded-r-lg"]))
    // A phone's menu offers each leg by its token.
    const trigger = headers[3]!.querySelector("[data-testid=phone-figure-menu]")!
    openPickerMenu(trigger)
    expect(pickerMenuLabels()).toEqual(["USD", "Time", "WETH", "USDT", "Wallet"])
    pickFromMenu(trigger, "WETH")
    expect(screen.getAllByRole("row")[1]!.children[3]!.textContent).toBe(cells[5]!.textContent)
  })

  // B7: older rows than the first page are a "Show more" away, and the press turns to the first of them.
  it("reads older rows with Show more and turns to the page of the first one read", () => {
    const onShowMore = vi.fn()
    const { rerender } = render(
      <DetailTransactionTable transactions={makeRows(25)} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} onShowMore={onShowMore} />,
    )
    const button = screen.getByRole("button", { name: "Show more" })
    fireEvent.click(button)
    expect(onShowMore).toHaveBeenCalledTimes(1)
    rerender(
      <DetailTransactionTable transactions={makeRows(25)} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} onShowMore={onShowMore} loadingMore />,
    )
    expect(screen.getByRole("button", { name: "Show more" })).toBeDisabled()
    rerender(
      <DetailTransactionTable transactions={makeRows(50)} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} onShowMore={onShowMore} />,
    )
    // Row 26 is the first of page 3 (rows 21 to 30).
    expect(screen.getByText("26")).toBeInTheDocument()
    expect(screen.getByText("21")).toBeInTheDocument()
    expect(screen.queryByText("31")).toBeNull()
    // At the end of the stored rows there is no more to read.
    rerender(<DetailTransactionTable transactions={makeRows(50)} kindConfig={LEND_KIND_CONFIG} context={{ assetSymbol: "USDC" }} />)
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
  })
})
