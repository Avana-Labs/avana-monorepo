import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AskAILoadingBody, takeAskAIEarlyClick } from "@/app/ask/components/ask-ai-skeleton"

afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe("Ask AI loading body", () => {
  it("shows the real welcome, composer and starter chips on a fresh open, not a skeleton", () => {
    const { container } = render(<AskAILoadingBody />)

    // Nobody is known yet: the neutral greeting, never "Welcome back" to a first-time visitor.
    expect(screen.getByRole("heading").textContent).toMatch(/^(Good morning!|Good afternoon!|Good evening!|Hello!)$/)
    expect(screen.queryByText(/back/i)).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Ask Avana about markets/)).toBeDisabled()
    for (const chip of ["Markets", "Positions", "Borrow", "Charts", "Stress test"])
      expect(screen.getByText(chip)).toBeInTheDocument()
    expect(screen.queryByTestId("ask-ai-thread-skeleton")).not.toBeInTheDocument()
    // Only the side panels are grey while they load (B1d): the welcome and composer are real.
    expect(container.querySelector("section")!.querySelectorAll(".skeleton-shimmer").length).toBe(0)
  })

  it("shows the message skeleton when reopening a stored chat", async () => {
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "t1")
    render(<AskAILoadingBody />)

    expect(await screen.findByTestId("ask-ai-thread-skeleton")).toBeInTheDocument()
    expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  })

  it("keeps a click on Check-ins made while loading, for the live list to open", () => {
    render(<AskAILoadingBody />)
    screen.getByTestId("ask-ai-loading-checkins").click()
    expect(takeAskAIEarlyClick()).toBe("checkins")
    // Taken once: the pop-up does not reopen on a later mount.
    expect(takeAskAIEarlyClick()).toBeNull()
  })

  it("opens on the chat skeleton in a new tab when this device has chats, so the welcome never flashes first", async () => {
    window.localStorage.setItem("avana.ask-ai.has-chats", "1")
    render(<AskAILoadingBody />)

    expect(await screen.findByTestId("ask-ai-thread-skeleton")).toBeInTheDocument()
    expect(screen.queryByRole("heading")).not.toBeInTheDocument()
  })
})
