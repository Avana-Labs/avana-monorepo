import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionLeverageRuler, leverageSegments } from "@/app/components/action-page/action-leverage-ruler"

afterEach(() => cleanup())

const segments = () => screen.getAllByTestId("action-leverage-segment")
const fills = () => segments().map((segment) => Number(segment.getAttribute("data-fill")))

describe("ActionLeverageRuler", () => {
  it("shows Multiplier header, value pill, and five evenly spaced scale ticks", () => {
    render(<ActionLeverageRuler value="1" onChange={() => {}} />)

    expect(screen.getByTestId("action-leverage-ruler")).toHaveTextContent("Multiplier")
    // L9: no value pill on the label row; the thumb holds the value, and a hidden live region reads it out.
    expect(screen.queryByTestId("action-leverage-pill")).toBeNull()
    expect(screen.getByTestId("action-leverage-thumb")).toHaveTextContent("1.0x")
    expect(screen.getByTestId("action-leverage-value")).toHaveTextContent("1x")

    const ticks = screen.getByTestId("action-leverage-ticks")
    expect(ticks).toHaveTextContent("1x")
    expect(ticks).toHaveTextContent("3.25x")
    expect(ticks).toHaveTextContent("5.5x")
    expect(ticks).toHaveTextContent("7.75x")
    // The last tick is the 10x ceiling, the same figure a market's max leverage shows.
    expect(ticks).toHaveTextContent("10x")
    expect(ticks).not.toHaveTextContent("9.99x")
  })

  it("updates the pill when the slider moves through 0.01 steps", () => {
    const onChange = vi.fn()
    render(<ActionLeverageRuler value="2" onChange={onChange} label="Multiplier" />)

    const slider = screen.getByRole("slider", { name: "Multiplier" })
    fireEvent.change(slider, { target: { value: "6.7" } })

    expect(onChange).toHaveBeenCalledWith("6.7")
  })

  it("exposes the slider with an accessible label", () => {
    render(<ActionLeverageRuler value="2" onChange={() => {}} label="Multiplier" />)

    expect(screen.getByRole("slider", { name: "Multiplier" })).toBeInTheDocument()
  })

  it("supports percentage formatting for bounded action controls", () => {
    render(
      <ActionLeverageRuler
        value="25"
        onChange={() => {}}
        label="Percentage to remove"
        valueSuffix="%"
        subvalue="Estimated removal · $10,903.25"
        min={0}
        max={100}
        step={1}
      />,
    )

    expect(screen.queryByTestId("action-leverage-pill")).toBeNull()
    expect(screen.getByTestId("action-leverage-thumb")).toHaveTextContent("25%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("0%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("25%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("50%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("75%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("100%")
    expect(screen.getByText("Estimated removal · $10,903.25")).toBeInTheDocument()
  })

  it("does not duplicate the only tick when the range has one value", () => {
    render(<ActionLeverageRuler value="1" onChange={() => {}} min={1} max={1} step={1} />)

    expect(screen.getByTestId("action-leverage-ticks").children).toHaveLength(1)
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("1x")
    expect(segments()).toHaveLength(1)
  })

  it("does not render number input, recommended copy, or USD endpoints", () => {
    render(<ActionLeverageRuler value="2" onChange={() => {}} />)

    expect(screen.queryByRole("spinbutton")).toBeNull()
    expect(screen.queryByText(/Recommended up to/i)).toBeNull()
    expect(screen.queryByText(/USD/)).toBeNull()
  })
})

// C25 (Josue, 3 Dec 2026): the Robinhood pattern.
describe("ActionLeverageRuler as a segmented track", () => {
  it("draws a segment between each pair of marks of the market's range, filled up to the value", () => {
    render(<ActionLeverageRuler value="2" onChange={() => {}} min={1} max={3} />)
    expect(screen.getByTestId("action-leverage-ticks").textContent).toBe("1x1.5x2x2.5x3x")
    expect(fills()).toEqual([100, 100, 0, 0])
    cleanup()
    render(<ActionLeverageRuler value="2.25" onChange={() => {}} min={1} max={3} />)
    expect(fills()).toEqual([100, 100, 50, 0])
  })

  it("fills in one cyan gradient, light at the start to full cyan at the value", () => {
    const [first, second, third] = leverageSegments(5, 0.5)
    expect(first!.startAlpha).toBeCloseTo(0.4)
    expect(second!.endAlpha).toBeCloseTo(1)
    expect(first!.endAlpha).toBeCloseTo(second!.startAlpha)
    expect(third!.fill).toBe(0)
    render(<ActionLeverageRuler value="2" onChange={() => {}} min={1} max={3} />)
    const fill = segments()[1]!.firstElementChild as HTMLElement
    expect(fill.style.backgroundImage).toContain("hsl(var(--brand) / 1)")
  })

  it("holds the value in a round cyan thumb, starting at the value it is given", () => {
    render(<ActionLeverageRuler value="2" onChange={() => {}} min={1} max={3} label="Leverage" />)
    expect(screen.getByTestId("action-leverage-thumb")).toHaveTextContent("2.0x")
    const slider = screen.getByRole("slider", { name: "Leverage" })
    expect(slider).toHaveValue("2")
    expect(slider).toHaveAttribute("aria-valuetext", "2.0x")
    cleanup()
    // A position opened at 2.35x starts there, not at the market's minimum.
    render(<ActionLeverageRuler value="2.35" onChange={() => {}} min={1} max={3} label="Leverage" />)
    expect(screen.getByTestId("action-leverage-thumb")).toHaveTextContent("2.35x")
    expect(screen.getByRole("slider", { name: "Leverage" })).toHaveValue("2.35")
  })

  it("steps with the arrows and jumps to the ends with Home and End", () => {
    const onChange = vi.fn()
    render(<ActionLeverageRuler value="2" onChange={onChange} min={1} max={3} label="Leverage" />)
    const slider = screen.getByRole("slider", { name: "Leverage" })
    fireEvent.keyDown(slider, { key: "ArrowRight" })
    fireEvent.keyDown(slider, { key: "ArrowLeft" })
    fireEvent.keyDown(slider, { key: "ArrowUp" })
    fireEvent.keyDown(slider, { key: "Home" })
    fireEvent.keyDown(slider, { key: "End" })
    expect(onChange.mock.calls.map(([next]) => next)).toEqual(["2.01", "1.99", "2.01", "1", "3"])
  })

  it("uses the theme's tokens, so light and dark both follow: white value on cyan, ring in the page colour", () => {
    render(<ActionLeverageRuler value="2" onChange={() => {}} min={1} max={3} />)
    const thumb = screen.getByTestId("action-leverage-thumb").className.split(" ")
    expect(thumb).toEqual(expect.arrayContaining(["rounded-full", "bg-brand", "text-brand-foreground", "ring-4", "ring-background"]))
    for (const segment of segments()) expect(segment.className.split(" ")).toContain("bg-muted")
    const ruler = screen.getByTestId("action-leverage-ruler").innerHTML
    expect(ruler).not.toMatch(/#[0-9a-f]{3,6}\b/i)
  })
})
