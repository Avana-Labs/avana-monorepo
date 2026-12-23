import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import { AskAIToolActivity, toolStepsFromParts } from "../components/ask-ai-tool-activity"

describe("Ask AI tool activity", () => {
  it("reads each tool call of a streamed answer, in order, with where it stands", () => {
    const steps = toolStepsFromParts([
      { type: "step-start" },
      { type: "tool-read_portfolio", toolCallId: "a", state: "output-available" },
      { type: "text", text: "Hi" },
      { type: "tool-get_reserve_details", toolCallId: "b", state: "input-available" },
      { type: "tool-propose_swap", toolCallId: "c", state: "output-error" },
    ])
    expect(steps).toEqual([
      { id: "a", name: "read_portfolio", state: "done" },
      { id: "b", name: "get_reserve_details", state: "running" },
      { id: "c", name: "propose_swap", state: "failed" },
    ])
    expect(toolStepsFromParts(undefined)).toEqual([])
  })

  it("lists the tools open while they run, each with its source, and folds a finished answer to one line", () => {
    const running = [
      { id: "a", name: "read_portfolio", state: "done" as const },
      { id: "b", name: "get_apy_history", state: "running" as const },
    ]
    const { rerender } = render(<AskAIToolActivity steps={running} streaming />)
    expect(screen.getByText("Using tools…")).toBeTruthy()
    expect(screen.getByText("Read your wallet")).toBeTruthy()
    expect(screen.getByText("Read APY history")).toBeTruthy()
    expect(screen.getAllByText("Aave").length).toBeGreaterThan(0)
    expect(screen.getByRole("button", { expanded: true })).toBeTruthy()

    rerender(
      <AskAIToolActivity steps={running.map((step) => ({ ...step, state: "done" as const }))} streaming={false} />,
    )
    expect(screen.getByText("Used 2 tools")).toBeTruthy()
    const toggle = screen.getByRole("button", { expanded: false })
    fireEvent.click(toggle)
    expect(screen.getByRole("button", { expanded: true })).toBeTruthy()
  })

  it("shows nothing without tool calls, and names an unknown tool plainly", () => {
    const { container, rerender } = render(<AskAIToolActivity steps={[]} streaming={false} />)
    expect(container.textContent).toBe("")
    rerender(<AskAIToolActivity steps={[{ id: "x", name: "new_tool", state: "done" }]} streaming={false} />)
    expect(screen.getByText("Used 1 tool")).toBeTruthy()
    expect(screen.getByText("Used a tool")).toBeTruthy()
  })
})
