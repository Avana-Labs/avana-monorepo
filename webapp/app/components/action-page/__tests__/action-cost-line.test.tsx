import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ActionCostLine, splitCostLabel } from "@/app/components/action-page/action-cost-line"

afterEach(cleanup)

describe("ActionCostLine", () => {
  it("is one line that never wraps, with or without a conversion", () => {
    const { rerender } = render(<ActionCostLine conversion="1 ETH = 1,464.26 USDC" fee="$0.75" cost="~ $0.87 · 0.0005 ETH" />)
    const line = () => screen.getByTestId("action-details-closed")
    expect(line().innerHTML).not.toContain("flex-wrap")
    expect(line()).toHaveTextContent("1 ETH = 1,464.26 USDC")
    expect(line()).toHaveTextContent("Avana fee $0.75")
    expect(line()).toHaveTextContent("~ $0.87")
    rerender(<ActionCostLine fee="$0.10" cost="~ $0.29 · 0.0002 ETH" />)
    expect(line().innerHTML).not.toContain("flex-wrap")
  })

  it("lets only the conversion and the ETH beside the gas give way; the fee and the dollar gas keep their width", () => {
    render(<ActionCostLine conversion="1 ETH = 1,464.26 USDC" fee="$0.75" cost="~ $0.87 · 0.0005 ETH" />)
    const eth = screen.getByText("· 0.0005 ETH")
    expect(eth.className).toContain("[@container(max-width:439.9px)]:hidden")
    expect(screen.getByText("~ $0.87").className).toContain("shrink-0")
    expect(screen.getByText("1 ETH = 1,464.26 USDC").className).toContain("truncate")
  })

  it("splits a cost label into its dollars and its ETH", () => {
    expect(splitCostLabel("~ $0.87 · 0.0005 ETH")).toEqual({ usd: "~ $0.87", eth: "0.0005 ETH" })
    expect(splitCostLabel("~ $0.29")).toEqual({ usd: "~ $0.29", eth: null })
  })
})
