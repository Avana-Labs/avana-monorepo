import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DetailTransactionTable } from "@/app/components/detail-transaction-table/DetailTransactionTable"
import { LEND_KIND_CONFIG } from "@/app/components/detail-transaction-table/kind-configs"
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
    // The USD column and the phone figure column, which shows USD first.
    expect(screen.getAllByRole("columnheader", { name: "USD" })).toHaveLength(2)
    expect(screen.getByText("1,200.00 USDC")).toBeInTheDocument()
    // The USD column's figure, and the phone figure column's, which shows the value first.
    expect(screen.getAllByText("$1.20K")).toHaveLength(2)
    expect(screen.getAllByRole("img", { name: "USDC" }).length).toBeGreaterThanOrEqual(1)
  })
})
