import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AskAILoadingBody, resetAskAILoadingClock, takeAskAIEarlyClick } from "@/app/ask/components/ask-ai-skeleton"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  resetAskAILoadingClock()
  window.sessionStorage.clear()
  window.localStorage.clear()
})

describe("Ask AI loading body", () => {
  it("shows the real welcome, the phone's three starters and the one-line input on a fresh open, not a skeleton", () => {
    const { container } = render(<AskAILoadingBody />)

    // Nobody is known yet: a greeting without a name, never "Welcome back" to a first-time visitor.
    expect(screen.getByRole("heading").textContent).toMatch(
      /^(Good morning!|Good afternoon!|Good evening!|Hello!|What’s on your mind today\?|Good to see you!|Back at it again\?|What are we looking at today\?)$/,
    )
    expect(screen.queryByText(/welcome back/i)).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText("Ask Avana")).toBeDisabled()
    // The live page's starters, drawn in place (phones only) so nothing moves when it takes over.
    expect(screen.getByTestId("ask-ai-starters")).toHaveClass("md:hidden")
    expect(screen.getByTestId("ask-ai-starters").querySelectorAll("button")).toHaveLength(3)
    // From 768px to 1439px the closed list's rail of icons, as the live page draws it.
    expect(screen.getByTestId("ask-ai-rail")).toHaveClass("min-[1440px]:hidden")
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

  it("draws no script tag when React creates it on the client (the greeting script lives in the server's HTML only)", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { container } = render(<AskAILoadingBody />)
    expect(container.querySelector("script")).toBeNull()
    expect(errors.mock.calls.some((call) => String(call[0]).includes("Encountered a script tag"))).toBe(false)
    errors.mockRestore()
  })

  it("says it is connecting once the wait passes 1.5 s, across the copies the page draws as it boots", () => {
    vi.useFakeTimers()
    const first = render(<AskAILoadingBody />)
    expect(screen.getByTestId("ask-ai-loading-input")).toHaveAttribute("placeholder", "Ask Avana")
    act(() => void vi.advanceTimersByTime(1_000))
    first.unmount()
    // The next copy keeps the same clock: half a second later it says so.
    render(<AskAILoadingBody />)
    expect(screen.getByTestId("ask-ai-loading-input")).toHaveAttribute("placeholder", "Ask Avana")
    act(() => void vi.advanceTimersByTime(600))
    expect(screen.getByTestId("ask-ai-loading-connecting")).toHaveTextContent("Connecting…")
    // The live placeholder stays under it (one line either way), so the box keeps its size when the page swaps in.
    expect(screen.getByTestId("ask-ai-loading-input")).toHaveAttribute("placeholder", "Ask Avana")
  })

  it("opens on the new-chat welcome in a new tab even when this device has chats: /ask lands on a new chat", () => {
    window.localStorage.setItem("avana.ask-ai.has-chats", "1")
    render(<AskAILoadingBody />)

    expect(screen.queryByTestId("ask-ai-thread-skeleton")).not.toBeInTheDocument()
  })

  it("opens on the chat skeleton when this tab had a chat open, so the welcome never flashes before it", async () => {
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test")
    render(<AskAILoadingBody />)

    expect(await screen.findByTestId("ask-ai-thread-skeleton")).toBeInTheDocument()
    expect(screen.queryByRole("heading")).not.toBeInTheDocument()
    window.sessionStorage.clear()
  })
})
