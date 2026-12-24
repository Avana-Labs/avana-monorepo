import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { ActionCostLine, ActionDetailsLine, ActionMetricsBlock } from "@/app/components/action-page/action-metrics"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import type { ActionMetricRow, ActionPreviewUi } from "@/app/lib/action-system/contracts"

afterEach(cleanup)

const rows: ActionMetricRow[] = [
  { id: "hf", label: "Health factor", value: "1.80", before: "∞", after: "1.80" },
  { id: "position-debt", label: "Position debt", value: "$0 → $15,000", before: "$0", after: "$15,000" },
  { id: "ltv", label: "LTV", value: "60%", priority: "detail" },
  { id: "swap-fee-apr", label: "Swap fee APY", value: "8%", priority: "detail" },
]

/** A truly long list (eight longer rows past the two shown): only that earns "Show more" (#34). */
const longRows: ActionMetricRow[] = [
  ...rows,
  { id: "borrow-apr", label: "Borrow APY", value: "5%", priority: "detail" },
  { id: "net-apy", label: "Net APY", value: "4%", priority: "detail" },
  { id: "r1", label: "Row 1", value: "1", priority: "detail" },
  { id: "r2", label: "Row 2", value: "2", priority: "detail" },
  { id: "r3", label: "Row 3", value: "3", priority: "detail" },
  { id: "r4", label: "Row 4", value: "4", priority: "detail" },
  { id: "r5", label: "Row 5", value: "5", priority: "detail" },
]

describe("ActionMetricsBlock Show more", () => {
  it("shows the key rows and keeps three or more longer rows behind a closed Show more toggle", () => {
    render(<ActionMetricsBlock rows={longRows} more={<div data-testid="extra">Risk figures</div>} />)
    expect(screen.getByTestId("action-health-factor-card")).toBeInTheDocument()
    expect(screen.getByTestId("metric-position-debt")).toBeInTheDocument()
    // Topped up to two shown lines from the longer rows.
    expect(screen.getByTestId("metric-ltv")).toBeInTheDocument()
    expect(screen.queryByTestId("metric-swap-fee-apy")).toBeNull()
    expect(screen.queryByTestId("extra")).toBeNull()

    const toggle = screen.getByTestId("action-metrics-more-toggle")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(toggle).toHaveAccessibleName("Show more")
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAccessibleName("Show less")
    expect(screen.getByTestId("metric-ltv")).toBeInTheDocument()
    expect(screen.getByTestId("metric-swap-fee-apy")).toBeInTheDocument()
    expect(screen.getByTestId("extra")).toBeInTheDocument()
  })

  it("opens from the keyboard", async () => {
    const user = userEvent.setup()
    render(<ActionMetricsBlock rows={longRows} />)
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

  it("shows one or two longer rows flat instead of behind a toggle", () => {
    render(<ActionMetricsBlock rows={rows} />)
    expect(screen.queryByTestId("action-metrics-more-toggle")).toBeNull()
    expect(screen.getByTestId("metric-ltv")).toBeInTheDocument()
    expect(screen.getByTestId("metric-swap-fee-apy")).toBeInTheDocument()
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

// S7-115: the review states each fee on its own line and exactly what the wallet sends and receives.
describe("What the wallet moves", () => {
  it("lists it before the fee and the network cost", () => {
    const given = { ...preview(rows), walletSends: "1,001 USDC", walletReceives: "WETH / USDC LP", networkCostLabel: "~ $0.42" }
    render(<ActionReviewStage title="Review" preview={given} primaryLabel="Loop" />)
    const ids = ["metric-you-send", "metric-you-receive", "metric-avana-fee", "metric-network-fee"]
    const found = ids.map((id) => screen.getByTestId(id))
    expect(found[0]).toHaveTextContent("1,001 USDC")
    expect(found[1]).toHaveTextContent("WETH / USDC LP")
    for (let i = 1; i < found.length; i++)
      expect(found[i - 1]!.compareDocumentPosition(found[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe("ActionCostLine", () => {
  it("moves the fee and the gas under a rate they do not fit beside, so a phone reads the rate whole", () => {
    render(<ActionCostLine conversion="1 USDC = 0.0000206 WBTC" fee="<$0.01" cost="< $0.01 · < 0.0001 ETH" />)
    const line = screen.getByTestId("action-details-closed").firstElementChild!
    expect(line).toHaveClass("flex-wrap")
    // Each part wraps with its own dot, which the line's pull to the start hides where it opens a line.
    expect([...line.children].map((part) => part.textContent)).toEqual(["1 USDC = 0.0000206 WBTC", "·Avana fee <$0.01", "·< $0.01 · < 0.0001 ETH"])
    expect(line).toHaveClass("-ms-4")
    expect(screen.getByTestId("action-details-closed")).toHaveClass("overflow-hidden")
  })
})

describe("ActionDetailsLine", () => {
  // 22 Dec: the closed line is only the cost (Avana fee · gas); the chevron opens the rest, never the fee again.
  it("states only the Avana fee and the network cost on the closed line; the chevron opens the rest", () => {
    render(
      <ActionDetailsLine
        rows={[
          { id: "summary-rate", label: "Borrow APY", value: "4.20%", priority: "detail" },
          { id: "health-factor", label: "Health factor", value: "1.85", before: "2.10", after: "1.85" },
          { id: "summary-fee", label: "Avana fee", value: "$0.10", priority: "detail" },
          { id: "summary-network-cost", label: "Network cost", value: "$0.29", priority: "detail" },
        ]}
      />,
    )
    const closed = screen.getByTestId("action-details-closed")
    expect(closed).toHaveTextContent("Avana fee $0.10")
    expect(closed).toHaveTextContent("$0.29")
    expect(closed).not.toHaveTextContent("4.20%")
    expect(closed).not.toHaveTextContent("HF")
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    expect(screen.getByTestId("metric-borrow-apy")).toHaveTextContent("4.20%")
    expect(screen.getByTestId("action-health-factor-card")).toBeInTheDocument()
    expect(screen.queryByTestId("metric-avana-fee")).toBeNull()
  })

  it("keeps a non-conversion rate off the one closed line, whose fee and gas never truncate", () => {
    render(
      <ActionDetailsLine
        rows={[
          { id: "summary-rate", label: "Collateral factor", value: "90.00%" },
          { id: "health-factor", label: "Health factor", value: "∞" },
          { id: "summary-network-cost", label: "Network cost", value: "~ $0.93 · 0.0006 ETH", priority: "detail" },
        ]}
      />,
    )
    const closed = screen.getByTestId("action-details-closed")
    expect(closed).toHaveTextContent("~ $0.93 · 0.0006 ETH")
    expect(closed).not.toHaveTextContent("90.00%")
    expect(closed.firstElementChild).toHaveClass("flex-nowrap")
    expect(closed.innerHTML).not.toMatch(/truncate/)
    fireEvent.click(screen.getByTestId("action-details-toggle"))
    expect(screen.getByTestId("metric-collateral-factor")).toHaveTextContent("90.00%")
  })
})
