import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (value: string) => value }) }))

import { SwapQuoteSummary } from "../action-metrics"

const preview = (overrides: Partial<ActionPreviewUi> = {}): ActionPreviewUi =>
  ({
    allowed: true,
    amountLabel: "1 ETH",
    rateLabel: "Rate",
    rateValue: "1 ETH = 1,581.84 USDC",
    metrics: [
      { id: "minimum-received", label: "Minimum received", value: "1,573.93 USDC" },
      { id: "price-impact", label: "Price impact", value: "0.04%" },
      { id: "provider", label: "Provider", value: "Sandbox" },
      { id: "max-slippage", label: "Max slippage", value: "Auto · 0.5%", priority: "detail" },
    ],
    platformFeeLabel: "$1.58",
    networkCostLabel: "$0.29",
    validationErrors: [],
    warnings: [],
    ...overrides,
  }) as ActionPreviewUi

afterEach(cleanup)

// Uniswap's collapsed quote row on the swap configure step.
describe("SwapQuoteSummary", () => {
  it("shows the rate, the Avana fee and the network cost on one closed line", () => {
    render(<SwapQuoteSummary preview={preview()} />)
    const toggle = screen.getByTestId("swap-quote-summary-toggle")
    expect(toggle).toHaveTextContent(/^1 ETH = 1,581\.84 USDC\s*·\s*Avana fee \$1\.58\s*·\s*\$0\.29$/)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId(/^metric-/)).toBeNull()
  })

  it("leaves an unstated network cost off the closed line", () => {
    render(<SwapQuoteSummary preview={preview({ networkCostLabel: "—" })} />)
    expect(screen.getByTestId("swap-quote-summary-toggle")).toHaveTextContent(/^1 ETH = 1,581\.84 USDC\s*·\s*Avana fee \$1\.58$/)
  })
})
