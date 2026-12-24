import { cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/i18n/use-translation", () => ({
  useTranslation: () => ({ t: (key: string) => key, language: "en" }),
}))

import { TransactionReceipt } from "@/app/components/action-page/transaction-receipt"
import { ReceiptSkeleton } from "../receipt-skeleton"

afterEach(cleanup)

const TONE_CLASSES = /\s*\b(border-t-(emerald|amber|rose)-500\/70|border-t-brand|border-brand|bg-brand|text-white|border-t-border|border-(emerald|amber|rose)-500\/30|bg-(emerald|amber|rose)-500\/10|text-(emerald|amber|rose)-(300|500)|border-transparent|animate-in|fade-in|slide-in-from-top-2|duration-500|motion-reduce:animate-none)\b/g

const plain = (className: string) => className.replace(TONE_CLASSES, "").replace(/\s+/g, " ").trim()

/** The receipt's boxes: the card, the pill row and pill, the centre block, the rows and the barcode block. */
function receiptBoxes(root: Element) {
  const card = root.firstElementChild!
  const inner = card.firstElementChild!
  const [pillRow, centre, list, barcode] = Array.from(inner.children)
  // The rows, whether or not a box around them holds the line above and "Show more".
  const rows = list!.matches(".divide-y") ? list! : list!.querySelector(".divide-y")!
  const text = centre!.children[1]!
  return {
    root: root.className,
    card: plain(card.className),
    inner: inner.className,
    pillRow: pillRow!.className,
    pill: plain(pillRow!.firstElementChild!.className),
    centre: centre!.className,
    text: text.className,
    title: text.children[0]!.className,
    receiptLine: text.children[1]!.className,
    lineAboveRows: list!.classList.contains("border-t"),
    linesBetweenRows: rows.classList.contains("divide-border"),
    row: rows.firstElementChild!.className,
    barcode: barcode!.className,
    barcodeText: barcode!.lastElementChild!.className.replace(/\btext-muted-foreground\b/, "").replace(/\s+/g, " ").trim(),
  }
}

// T1 (3 Dec 2026): the receipt page drew a 128px grey block while it read the transaction, and the receipt that
// replaced it is several times taller, so the buttons under it jumped down. The skeleton is now the receipt's card.
describe("receipt skeleton", () => {
  it("draws TransactionReceipt's card, pill, centre block, rows and barcode", () => {
    const receipt = receiptBoxes(
      render(
        <TransactionReceipt
          data={{
            title: "Borrow successful",
            symbol: "USDC",
            amountLabel: "100 USDC",
            amountUsd: 100,
            platformFeeUsd: 0.1,
            dateMs: Date.UTC(2026, 11, 3),
            hash: "0x" + "ab".repeat(32),
            animate: false,
          }}
        />,
      ).getByTestId("transaction-receipt"),
    )
    cleanup()
    const skeleton = receiptBoxes(render(<ReceiptSkeleton />).getByTestId("receipt-loading"))
    expect(skeleton).toEqual(receipt)
  })
})
