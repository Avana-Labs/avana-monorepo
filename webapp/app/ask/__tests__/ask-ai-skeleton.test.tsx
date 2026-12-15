import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAILoadingBody } from "@/app/ask/components/ask-ai-skeleton"

afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
})

describe("Ask AI loading body", () => {
  it("shows the real welcome, composer and starter chips on a fresh open, not a skeleton", () => {
    const { container } = render(<AskAILoadingBody />)

    expect(screen.getByText("Welcome back!")).toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Ask Avana about markets/)).toBeDisabled()
    for (const chip of ["Markets", "Positions", "Borrow", "Risk", "Stress test"]) expect(screen.getByText(chip)).toBeInTheDocument()
    expect(screen.queryByTestId("ask-ai-thread-skeleton")).not.toBeInTheDocument()
    // Only the side panels are grey while they load (B1d): the welcome and composer are real.
    expect(container.querySelector("section")!.querySelectorAll(".skeleton-shimmer").length).toBe(0)
  })

  it("shows the message skeleton when reopening a stored chat", async () => {
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "t1")
    render(<AskAILoadingBody />)

    expect(await screen.findByTestId("ask-ai-thread-skeleton")).toBeInTheDocument()
    expect(screen.queryByText("Welcome back!")).not.toBeInTheDocument()
  })
})
