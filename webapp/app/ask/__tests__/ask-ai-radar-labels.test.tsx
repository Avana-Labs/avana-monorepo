import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAIAnswerChartCard, RADAR_LABEL_ROOM } from "../components/ask-ai-answer-chart"

afterEach(cleanup)

const radar = {
  kind: "radar" as const,
  title: "Market comparison",
  axes: ["APY" as const, "Size" as const, "Max LTV" as const, "Utilization" as const],
  series: [
    { label: "cbETH / WETH", values: [4.2, 1_200_000, 80, 61] },
    { label: "wstETH / WETH", values: [3.1, 9_400_000, 78, 70] },
  ],
}

// "Utilization" was cut to "Utilizatio" on the card's edge, and a phone's legend cut off its last figure.
describe("a radar chart's labels", () => {
  it("run outward from their corner inside room kept for them", () => {
    const { container } = render(<AskAIAnswerChartCard chart={radar} />)
    const svg = container.querySelector("svg")!
    expect(svg.getAttribute("viewBox")).toBe(`${-RADAR_LABEL_ROOM} 0 ${200 + RADAR_LABEL_ROOM * 2} 200`)
    const anchors = Object.fromEntries(Array.from(svg.querySelectorAll("text")).map((text) => [text.textContent, text.getAttribute("text-anchor")]))
    expect(anchors).toEqual({ APY: "middle", Size: "start", "Max LTV": "middle", Utilization: "end" })
  })

  it("list each figure whole, so a narrow card wraps them", () => {
    render(<AskAIAnswerChartCard chart={radar} />)
    const figures = screen.getAllByTestId("ask-ai-radar-figures")[0]!
    const shown = Array.from(figures.children).map((figure) => figure.textContent ?? "")
    expect(shown.map((figure) => figure.split(" ")[0])).toEqual(["APY", "Size", "Max", "Utilization"])
    expect(shown[3]).toMatch(/^Utilization 61/)
    expect(figures.textContent).not.toContain("·")
  })
})
