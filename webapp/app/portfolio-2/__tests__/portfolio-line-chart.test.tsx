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

  it("draws straight segments, and a day's cents of interest stay a small move", () => {
    const interest: PortfolioChartLine[] = [
      { ...LINES[0]!, points: series([1_000, 1_100, 1_050]) },
      { ...LINES[1]!, points: series([20_000, 20_000.5, 20_001]) },
    ]
    const { plotted, plotTop, plotBottom } = plotPortfolioLines(interest, 600, 220)
    expect(plotted[0]!.path).not.toMatch(/C/)
    const borrowed = plotted[1]!.points.map((point) => point.y)
    expect(Math.max(...borrowed) - Math.min(...borrowed)).toBeLessThan((plotBottom - plotTop) * 0.05)
  })

  it("marks the live end of every line, not only the balance", () => {
    const { getAllByTestId } = render(<PortfolioLineChart lines={LINES} height={220} onScrub={() => undefined} />)
    expect(getAllByTestId("portfolio2-live-dot")).toHaveLength(3)
  })

  it("has no value axis, no date row and no third-party mark", () => {
    const { container } = render(<PortfolioLineChart lines={LINES} height={220} onScrub={() => undefined} />)
    // The tooltip gives the time and the value: the plot itself carries no words.
    expect(container.querySelectorAll("svg text")).toHaveLength(0)
    expect(container.querySelector("a")).toBeNull()
  })

  it("keeps the ranges on the legend's row and one line always shown", () => {
    render(
      <PortfolioLineChart lines={LINES} height={220} controls={<span>ranges</span>} onScrub={() => undefined} />,
    )
    expect(screen.getByText("ranges")).toBeInTheDocument()
    const toggles = ["Balance", "Borrowed", "Health Factor"].map((name) => screen.getByRole("button", { name }))
    toggles.forEach((button) => fireEvent.click(button))
    expect(toggles.map((button) => button.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"])
  })
})
