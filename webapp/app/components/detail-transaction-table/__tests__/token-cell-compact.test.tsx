import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { TransactionTokenCell, compactTokenLabel } from "../transaction-token-cell"
import { resetAppSettingsForTests, setAppSettings } from "@/app/lib/settings/app-settings"
import type { DetailTransactionRow } from "@/app/lib/detail-page/transaction-history"

const row: DetailTransactionRow = {
  id: "deposit-1",
  at: "2026-12-30T14:00:00.000Z",
  kind: "deposit",
  amountLabel: "$1,120.40",
  amountUsd: 1_120.4,
  tokenSymbol: "GHO",
  tokenAmountLabel: "1,000.20",
  walletLabel: "0x109E…8De1",
  txHashShort: "0xa589…c122",
}

afterEach(() => {
  cleanup()
  resetAppSettingsForTests()
})

// An Activity row read "1,000.20 GHO" beside "$1.12K" with Compact numbers on: the token amount follows the setting its value does.
describe("a transaction row's token amount", () => {
  it("shortens with Compact numbers on", () => {
    act(() => setAppSettings({ compactNumbers: true }))
    render(<TransactionTokenCell row={row} />)
    expect(screen.getByText("1.00K GHO")).toBeInTheDocument()
  })

  it("stays whole with Compact numbers off", () => {
    act(() => setAppSettings({ compactNumbers: false }))
    render(<TransactionTokenCell row={row} />)
    expect(screen.getByText("1,000.20 GHO")).toBeInTheDocument()
  })

  it("keeps an amount under 1,000 whole and leaves a label that is no amount alone", () => {
    expect(compactTokenLabel("309.97", true)).toBe("309.97")
    expect(compactTokenLabel("<0.01", true)).toBe("<0.01")
    expect(compactTokenLabel("12,513.00", true)).toBe("12.51K")
  })
})
