import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PortfolioLineChart, plotPortfolioLines, type PortfolioChartLine } from "../chart/portfolio-line-chart"

vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))

const HOUR = 60 * 60 * 1000
const START = Date.UTC(2026, 11, 30, 12)
const series = (values: number[]) => values.map((value, i) => ({ time: START + i * HOUR, value, label: "" }))
const usd = (value: number) => `$${value}`

const LINES: PortfolioChartLine[] = [
  { id: "netValue", label: "Balance", color: "#978EFF", points: series([1_000, 1_100, 1_050]), scale: "usd", area: true, format: usd },
  { id: "borrowed", label: "Borrowed", color: "#E8870E", points: series([80, 90, 100]), scale: "usd", format: usd },
  { id: "healthFactor", label: "Health Factor", color: "#16A34A", points: series([2.1, 9, 1.9]), scale: "ratio", format: String },
]

afterEach(cleanup)

describe("Portfolio line chart", () => {
  it("draws every line inside the plot, the health factor capped where it draws", () => {
    const { plotted, plotBottom } = plotPortfolioLines(LINES, 600, 220)
    for (const { points } of plotted) {
      for (const point of points) {
        expect(point.y).toBeGreaterThanOrEqual(0)
        expect(point.y).toBeLessThanOrEqual(plotBottom)
      }
    }
    expect(plotted[2]!.points.map((point) => point.value)).toEqual([2.1, 5, 1.9])
  })

  it("has no value axis and no third-party mark, only dates under the plot", () => {
    const { container } = render(<PortfolioLineChart lines={LINES} range="1D" height={220} onScrub={() => undefined} />)
    const svgText = Array.from(container.querySelectorAll("svg text")).map((node) => node.textContent ?? "")
    expect(svgText.length).toBeGreaterThan(0)
    expect(svgText.some((text) => text.includes("$"))).toBe(false)
    expect(container.querySelector("a")).toBeNull()
  })

  it("keeps the ranges on the legend's row and one line always shown", () => {
    render(
      <PortfolioLineChart lines={LINES} range="1D" height={220} controls={<span>ranges</span>} onScrub={() => undefined} />,
    )
    expect(screen.getByText("ranges")).toBeInTheDocument()
    const toggles = ["Balance", "Borrowed", "Health Factor"].map((name) => screen.getByRole("button", { name }))
    toggles.forEach((button) => fireEvent.click(button))
    expect(toggles.map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"])
  })
})
