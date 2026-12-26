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
    expect(title).toHaveTextContent("Position preview")
    expect(title.querySelector("svg")).toBeNull()
  })

  it("reads Summary for an action that leaves no position", () => {
    render(
      <ActionReviewStage
        title="Review swap"
        preview={preview}
        buy={{ label: "Buy", amount: "99.80", assetSymbol: "GHO", approxUsdLabel: "$99.80" }}
      />,
    )
    expect(screen.getByTestId("position-preview-title")).toHaveTextContent("Summary")
    cleanup()
    render(<ActionReviewStage title="Review redemption" preview={preview} previewTitle="Summary" />)
    expect(screen.getByTestId("position-preview-title")).toHaveTextContent("Summary")
  })

  it("keeps Position preview where the action changes a position", () => {
    render(<ActionReviewStage title="Review deposit" preview={preview} />)
    expect(screen.getByTestId("position-preview-title")).toHaveTextContent("Position preview")
  })
})
