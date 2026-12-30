import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (key: string) => key, language: "en" }) }))

import { TransactionReceipt, type TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"

afterEach(cleanup)

function textOf(data: Partial<TransactionReceiptData>) {
  render(<TransactionReceipt data={{ title: "Done", symbol: "ETH", animate: false, compact: true, ...data }} />)
  return screen.getByTestId("transaction-receipt")
}

// Receipts repeated the same figure in two rows.
describe("a receipt states each figure once", () => {
  it("merges the amount with what the wallet sent when they are the same", () => {
    const receipt = textOf({ amountRowLabel: "Pledge", amountLabel: "$5,158.10", walletSends: "FRAX / USDC LP ($5,158.10)" })
    expect(receipt).toHaveTextContent("PledgeFRAX / USDC LP ($5,158.10)")
    expect(receipt).not.toHaveTextContent("You sent")
  })

  it("keeps both rows when the wallet sent another figure, however alike its digits", () => {
    const receipt = textOf({ amountRowLabel: "Deposit", amountLabel: "1 ETH", walletSends: "1.001 ETH" })
    expect(receipt).toHaveTextContent("Deposit1 ETH")
    expect(receipt).toHaveTextContent("You sent1.001 ETH")
  })

  it("names what a close gives back as received, once", () => {
    const back = "USDC / USDT LP + 0.30 USDC"
    const receipt = textOf({ amountRowLabel: "Close", amountLabel: "USDC / USDT", walletReceives: back })
    expect(receipt).toHaveTextContent(`You received${back}`)
    expect(receipt).not.toHaveTextContent("Close")
    expect(screen.getAllByText("You received")).toHaveLength(1)
  })
})
