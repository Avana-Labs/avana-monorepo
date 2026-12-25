import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"

afterEach(() => cleanup())

describe("ActionLeverageRuler", () => {

  it("updates the pill when the slider moves through 0.01 steps", () => {
    const onChange = vi.fn()
    render(<ActionLeverageRuler value="2" onChange={onChange} label="Multiplier" />)

    const slider = screen.getByRole("slider", { name: "Multiplier" })
    fireEvent.change(slider, { target: { value: "6.7" } })

    expect(onChange).toHaveBeenCalledWith("6.7")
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
    // No "0%" chip: removing nothing is no choice; the marks after it keep their places.
    const chips = [...screen.getByTestId("action-leverage-ticks").querySelectorAll("button")].map((chip) => chip.textContent)
    expect(chips).not.toContain("0%")
    expect(screen.getByTestId("action-leverage-ticks").children).toHaveLength(5)
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("25%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("50%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("75%")
    expect(screen.getByTestId("action-leverage-ticks")).toHaveTextContent("100%")
    expect(screen.getByText("Estimated removal · $10,903.25")).toBeInTheDocument()
  })
})

// The Robinhood pattern.
describe("ActionLeverageRuler as a segmented track", () => {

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
})
