import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionMetricsBlock } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionSettingsPopover, parseCustomSlippageBps } from "@/app/components/action-page/action-settings-popover"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"

afterEach(cleanup)

const rows: ActionMetricRow[] = [
  { id: "hf", label: "Health factor", value: "1.80", before: "∞", after: "1.80" },
  { id: "position-debt", label: "Position debt", value: "$0 → $15,000", before: "$0", after: "$15,000" },
  { id: "ltv", label: "LTV", value: "60%", priority: "detail" },
  { id: "swap-fee-apr", label: "Swap fee APR", value: "8%", priority: "detail" },
]

describe("ActionMetricsBlock Show more", () => {
  it("shows the key rows and keeps the longer rows behind a closed Show more toggle", () => {
    render(<ActionMetricsBlock rows={rows} more={<div data-testid="extra">Risk figures</div>} />)
    expect(screen.getByTestId("action-health-factor-card")).toBeInTheDocument()
    expect(screen.getByTestId("metric-position-debt")).toBeInTheDocument()
    expect(screen.queryByTestId("metric-ltv")).toBeNull()
    expect(screen.queryByTestId("extra")).toBeNull()

    const toggle = screen.getByTestId("action-metrics-more-toggle")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveAccessibleName("Show more")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAccessibleName("Show less")
    expect(screen.getByTestId("metric-ltv")).toBeInTheDocument()
    expect(screen.getByTestId("metric-swap-fee-apr")).toBeInTheDocument()
    expect(screen.getByTestId("extra")).toBeInTheDocument()
  })

  it("opens from the keyboard", async () => {
    const user = userEvent.setup()
    render(<ActionMetricsBlock rows={rows} />)
    const toggle = screen.getByTestId("action-metrics-more-toggle")
    toggle.focus()
    await user.keyboard("{Enter}")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await user.keyboard(" ")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
  })

  it("renders no toggle when nothing is behind it", () => {
    render(<ActionMetricsBlock rows={rows.filter((row) => row.priority !== "detail")} />)
    expect(screen.queryByTestId("action-metrics-more-toggle")).toBeNull()
  })
})

function preview(metrics: ActionMetricRow[]): ActionPreviewUi {
  return {
    allowed: true,
    amountLabel: "$10,000",
    amountValue: "10000",
    amountUsdLabel: "≈ $10,000",
    rateLabel: "",
    rateValue: "",
    marketLabel: "Market",
    marketValue: "",
    balanceLabel: "",
    balanceValue: "",
    maxAmount: null,
    metrics,
    platformFeeLabel: "~ $15.00",
    risk: null,
    blockedReason: null,
    validationErrors: [],
    warnings: [],
  }
}

describe("Costs row", () => {
  it("replaces the separate platform fee card on the review", () => {
    const { rerender } = render(<ActionReviewStage title="Review" preview={preview(rows)} primaryLabel="Loop" />)
    expect(screen.getByText("Avana Platform Fee")).toBeInTheDocument()
    rerender(
      <ActionReviewStage
        title="Review"
        preview={preview([...rows, { id: "costs", label: "Costs", value: "$15.75", tooltip: "breakdown" }])}
        primaryLabel="Loop"
      />,
    )
    expect(screen.queryByText("Avana Platform Fee")).toBeNull()
    expect(screen.getByTestId("metric-costs")).toBeInTheDocument()
  })
})

describe("ActionSettingsPopover", () => {
  it("validates a custom slippage as the action accepts it", () => {
    expect(parseCustomSlippageBps("1")).toBe(100)
    expect(parseCustomSlippageBps("0.25")).toBe(25)
    expect(parseCustomSlippageBps("5")).toBe(500)
    expect(parseCustomSlippageBps("5.1")).toBeNull()
    expect(parseCustomSlippageBps("0")).toBeNull()
    expect(parseCustomSlippageBps("abc")).toBeNull()
  })

  it("opens from the gear, sets a custom value or Auto, and closes on Escape", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(
      <ActionSettingsPopover slippageBps={null} autoSlippageBps={50} onSlippageChange={onChange} />,
    )
    const trigger = screen.getByTestId("action-settings-trigger")
    expect(trigger).toHaveAccessibleName("Transaction settings")
    expect(screen.queryByTestId("action-settings-slippage-badge")).toBeNull()

    await user.click(trigger)
    expect(screen.getByTestId("action-settings-popover")).toBeInTheDocument()
    const auto = screen.getByTestId("action-settings-slippage-auto")
    expect(auto).toHaveTextContent("Auto")
    expect(auto).toHaveAttribute("aria-pressed", "true")
    // The automatic value shows as the input's placeholder, beside its "%" suffix.
    expect(screen.getByLabelText("Custom slippage")).toHaveAttribute("placeholder", "0.5")
    await user.type(screen.getByLabelText("Custom slippage"), "1")
    expect(onChange).toHaveBeenLastCalledWith(100)
    await user.click(screen.getByTestId("action-settings-slippage-auto"))
    expect(onChange).toHaveBeenLastCalledWith(null)

    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("action-settings-popover")).toBeNull()

    rerender(<ActionSettingsPopover slippageBps={100} autoSlippageBps={50} onSlippageChange={onChange} />)
    expect(screen.getByTestId("action-settings-slippage-badge")).toHaveTextContent("1%")
    expect(trigger).toHaveAccessibleName("Transaction settings, Max slippage 1%")
  })

  it("flags a value outside the accepted range without applying it", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<ActionSettingsPopover slippageBps={null} autoSlippageBps={50} onSlippageChange={onChange} />)
    await user.click(screen.getByTestId("action-settings-trigger"))
    const input = screen.getByLabelText("Custom slippage")
    await user.type(input, "6")
    expect(onChange).not.toHaveBeenCalled()
    expect(input).toHaveAttribute("aria-invalid", "true")
    expect(screen.getByTestId("action-settings-slippage-hint")).toHaveTextContent("up to 5%")
    await user.click(screen.getByTestId("action-settings-slippage-auto"))
    expect(onChange).toHaveBeenLastCalledWith(null)
    expect(screen.queryByTestId("action-settings-slippage-hint")).toBeNull()
  })
})
