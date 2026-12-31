import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { PositionPreview } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import type { ActionPreviewUi } from "@/app/lib/action-system/contracts"

afterEach(cleanup)

const rows = [{ id: "summary-fee", label: "Avana fee", value: "$0.10" }]

const preview: ActionPreviewUi = {
  allowed: true,
  amountLabel: "100 USDC",
  amountUsdLabel: "$100.00",
  rateLabel: "",
  rateValue: "",
  marketLabel: "",
  marketValue: "",
  balanceLabel: "",
  balanceValue: "",
  maxAmount: 100,
  metrics: [{ id: "minimum-received", label: "Minimum received", value: "99.80 GHO" }],
  platformFeeLabel: "$0.10",
  risk: null,
  blockedReason: null,
  validationErrors: [],
  warnings: [],
}

describe("the review's preview line", () => {
  it("has no icon beside its title", () => {
    render(<PositionPreview rows={rows} />)
    const title = screen.getByTestId("position-preview-title")
    expect(title).toHaveTextContent("Summary")
    expect(title.querySelector("svg")).toBeNull()
  })

  it.each(["Review swap", "Review redemption", "Review deposit"])("reads Summary on %s", (name) => {
    render(<ActionReviewStage title={name} preview={preview} />)
    expect(screen.getByTestId("position-preview-title")).toHaveTextContent("Summary")
  })
})
