import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { mapLendDepositPreviewToActionUi } from "@/app/lib/action-system/adapters/lend-preview-mapper"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"

afterEach(cleanup)

const shown = (label: string) => screen.queryByText(label)

// Josue, 2 Dec 2026: the summary's key rows always show; "Show more" under the fee opens the longer rows.
describe("Lend deposit summary", () => {
  const preview = mapLendDepositPreviewToActionUi(
    {
      intent: { id: "intent-1" },
      allowed: true,
      validationErrors: [],
      warnings: [],
      before: { suppliedValueUsd: 0, currentApy: 0.0458, totalEarnedUsd: 0, rewardsEarnedUsd: 0 },
      after: { suppliedValueUsd: 3_000, currentApy: 0.0458, totalEarnedUsd: 0, rewardsEarnedUsd: 0 },
    } as never,
    { symbol: "ETH", amount: 1, marketLabel: "ETH · Volatile · Native", balanceAmount: 7.5, rewardsApy: 0 },
  )

  it("restores every row a first deposit used to show, the zero ones included", () => {
    render(<ActionReviewStage title="Review deposit" preview={preview} primaryLabel="Deposit" />)
    // Always shown: the Deposit APY and the platform fee.
    expect(shown("Deposit APY")).toBeInTheDocument()
    expect(shown("Avana Platform Fee")).toBeInTheDocument()
    for (const label of ["Market", "Supplied value", "APY", "Rewards APY", "Rewards earned", "Lifetime earnings"]) {
      expect(shown(label)).toBeNull()
    }

    fireEvent.click(screen.getByTestId("action-metrics-more-toggle"))
    expect(screen.getByText("ETH · Volatile · Native")).toBeInTheDocument()
    for (const label of ["Market", "Supplied value", "APY", "Rewards APY", "Rewards earned", "Lifetime earnings"]) {
      expect(shown(label)).toBeInTheDocument()
    }
  })
})

describe("Swap review summary", () => {
  const preview: ActionPreviewUi = {
    allowed: true,
    amountLabel: "1 ETH",
    amountUsdLabel: "$3,000.00",
    rateLabel: "Rate",
    rateValue: "1 ETH = 2,990 USDC",
    marketLabel: "Buy",
    marketValue: "2,990 USDC",
    balanceLabel: "Balance",
    balanceValue: "7.5 ETH",
    maxAmount: 7.5,
    metrics: [
      { id: "minimum-received", label: "Minimum received", value: "2,975.05 USDC" },
      { id: "price-impact", label: "Price impact", value: "0.33%" },
      { id: "provider", label: "Provider", value: "CoW Protocol" },
      { id: "max-slippage", label: "Max slippage", value: "Auto · 0.5%", priority: "detail" },
    ],
    platformFeeLabel: "$3.00",
    networkCostLabel: "$0.24",
    risk: null,
    blockedReason: null,
    validationErrors: [],
    warnings: [],
  }

  it("shows Rate, Minimum received, Price impact, Provider and the fees; the market and the rest under Show more", () => {
    render(<ActionReviewStage title="Review swap" preview={preview} primaryLabel="Swap" />)
    for (const label of ["Rate", "Minimum received", "Price impact", "Provider", "Avana Platform Fee", "Network cost"]) {
      expect(shown(label)).toBeInTheDocument()
    }
    expect(shown("Max slippage")).toBeNull()
    expect(shown("2,990 USDC")).toBeNull()

    fireEvent.click(screen.getByTestId("action-metrics-more-toggle"))
    expect(shown("Max slippage")).toBeInTheDocument()
    expect(screen.getByTestId("metric-buy")).toHaveTextContent("2,990 USDC")
  })
})
