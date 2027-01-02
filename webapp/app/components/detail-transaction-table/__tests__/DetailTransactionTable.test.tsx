import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DetailTransactionTable } from "@/app/components/detail-transaction-table/DetailTransactionTable"
import { LEND_KIND_CONFIG, LOOP_KIND_CONFIG } from "@/app/components/detail-transaction-table/kind-configs"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"
import { resetCanonicalPrices, setCanonicalPrices } from "@/app/lib/prices/canonical"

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
    // One USD column at every width: a narrow screen slides the table rather than swapping in a picked figure.
    expect(screen.getAllByRole("columnheader", { name: "USD" })).toHaveLength(1)
    // Compact numbers is on by default: the token amount shortens as its value does.
    expect(screen.getByText("1.20K USDC")).toBeInTheDocument()
    expect(screen.getAllByText("$1.20K")).toHaveLength(1)
    expect(screen.getAllByRole("img", { name: "USDC" }).length).toBeGreaterThanOrEqual(1)
  })

  it("writes a vault token's pair in the page title's order, with spaces", () => {
    render(
      <DetailTransactionTable
        transactions={[
          {
            id: "1",
            at: new Date().toISOString(),
            kind: "loop",
            amountLabel: "$100",
            amountUsd: 100,
            tokenAmountLabel: "1",
            tokenSymbol: "avuni-v2-WETH-USDC-F", // gitleaks:allow (a vault token symbol)
            txHashShort: "0xabc",
          },
        ]}
        kindConfig={LOOP_KIND_CONFIG}
        context={{ collateralSymbol: "USDC / WETH", borrowableSymbol: "USDC" }}
      />,
    )
    expect(screen.getByText("USDC / WETH")).toBeInTheDocument()
    expect(screen.queryByText("WETH/USDC")).toBeNull()
  })

  it("pages with one pager: its next arrow reads older rows at the last page, no Show more button", () => {
    const rows: DetailTransactionRow[] = Array.from({ length: 25 }, (_, index) => ({
      id: `row-${index}`,
      at: new Date(Date.now() - index * 60_000).toISOString(),
      kind: "supply",
      amountLabel: "$1",
      amountUsd: 1,
      tokenAmountLabel: "1",
      tokenSymbol: "USDC",
      txHashShort: `0x${index}`,
    }))
    const onShowMore = vi.fn()
    const { rerender } = render(
      <DetailTransactionTable transactions={rows} kindConfig={LEND_KIND_CONFIG} onShowMore={onShowMore} />,
    )
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull()
    const next = () => screen.getByRole("button", { name: "Next page" })
    fireEvent.click(next())
    fireEvent.click(next())
    expect(screen.getByText("21")).toBeInTheDocument()
    expect(onShowMore).not.toHaveBeenCalled()
    expect(next()).toBeEnabled()
    fireEvent.click(next())
    expect(onShowMore).toHaveBeenCalledTimes(1)

    rerender(<DetailTransactionTable transactions={rows} kindConfig={LEND_KIND_CONFIG} />)
    expect(next()).toBeDisabled()
  })
})
