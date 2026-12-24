import { describe, expect, it } from "vitest"
import { orderPreviewRows } from "@/app/lib/action-system/preview-rows"

const row = (id: string, label: string) => ({ id, label })

describe("orderPreviewRows", () => {
  it("puts the position's figures first under one set of names, Avana's own rows after them, the costs last", () => {
    const rows = [
      row("summary-network-cost", "Network cost"),
      row("summary-fee", "Avana fee"),
      row("wallet-sends", "You send"),
      row("hf", "Projected health factor"),
      row("net-apy", "Net APY"),
      row("remaining-debt", "Remaining debt"),
      row("summary-market", "Market"),
      row("execution-cost", "Execution cost (one-time)"),
    ]
    expect(orderPreviewRows(rows).map((item) => item.label)).toEqual([
      "Remaining Loan",
      "Position APY",
      "Health factor",
      "You send",
      "Market",
      "Execution cost (one-time)",
      "Avana fee",
      "Network Fee",
    ])
  })

  it("keeps the first of two rows that end with one name", () => {
    expect(orderPreviewRows([row("review-leverage", "Leverage"), row("position-leverage", "Position leverage")])).toEqual([row("review-leverage", "Leverage")])
  })
})
