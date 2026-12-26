import { cleanup, fireEvent, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

/**
 * The conversation: quotes picked from an answer go first in the
 * question, the bubble shows them muted behind a rule, a long question folds under "Show more", and images sit in a
 * row over the bubble.
 */
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }))
vi.mock("next/dynamic", () => ({ default: () => () => null }))
vi.mock("../components/ask-ai-side-panel", () => ({
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
}))
import { formatAskAIQuotes, splitAskAIQuotes } from "../components/ask-ai-quote"
import { DirectUserMessage } from "../components/ask-ai-thread"

afterEach(cleanup)

describe("a question's time", () => {
  it("shows on a touch screen when the question is tapped, and goes on the next tap", () => {
    const message = { id: "u1", role: "user", content: [{ type: "text", text: "Borrow 20 GHO" }], createdAt: new Date(2026, 0, 2, 9, 30), attachments: [], metadata: { custom: {} } }
    const { container } = render(<DirectUserMessage message={message as never} />)
    const time = container.querySelector("time")!
    expect(time.className).not.toMatch(/(^|\s)opacity-100(\s|$)/)
    fireEvent.pointerUp(container.firstElementChild!, { pointerType: "touch" })
    expect(time.className).toMatch(/(^|\s)opacity-100(\s|$)/)
    fireEvent.pointerUp(container.firstElementChild!, { pointerType: "touch" })
    expect(time.className).not.toMatch(/(^|\s)opacity-100(\s|$)/)
    // A mouse click is not a tap: hover shows it.
    fireEvent.pointerUp(container.firstElementChild!, { pointerType: "mouse" })
    expect(time.className).not.toMatch(/(^|\s)opacity-100(\s|$)/)
  })
})

describe("quotes", () => {
  it("go first in the question as > lines and come back out of it", () => {
    const sent = formatAskAIQuotes(["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], "Why so low?")
    expect(sent).toBe("> Health factor 1.81\n> on the ETH loop\n\n> Fee APY 2.4%\n\nWhy so low?")
    expect(splitAskAIQuotes(sent)).toEqual({ quotes: ["Health factor 1.81\non the ETH loop", "Fee APY 2.4%"], body: "Why so low?" })
    expect(splitAskAIQuotes("No quote here\n> later line")).toEqual({ quotes: [], body: "No quote here\n> later line" })
  })
})
