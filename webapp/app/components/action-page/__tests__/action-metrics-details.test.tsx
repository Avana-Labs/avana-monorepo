import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionDetailsLine } from "@/app/components/action-page/action-metrics"

afterEach(cleanup)

describe("ActionDetailsLine", () => {
  // The closed line is only the cost (Avana fee · gas); the chevron opens the rest, never the fee again.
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
})
