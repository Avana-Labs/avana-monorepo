import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * A saved chat, rendered by the page from fixture data: the answer's last "→" line becomes a one-tap reply, and the
 * status row names the model that wrote it (Josue, 23 Dec).
 */
// One stable array: a fresh [] on every read would look like new data each render.
const NO_PARTS: Array<{ messageId: string; parts: unknown }> = []
const partsMock = vi.fn<() => Array<{ messageId: string; parts: unknown }>>(() => NO_PARTS)
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: () => partsMock(),
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => async () => ({ threadId: "thread-test", title: "New Chat" }),
}))
const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))

import { AskAIPageClient } from "../ask-ai-page-client"
import { splitAskAIFollowUp } from "../components/ask-ai-thread"

// The chat this tab had open: /ask itself lands on a new chat (23 Dec deep dive), so these tests reopen it.
beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  messagesMock.mockReset()
  partsMock.mockReset()
  partsMock.mockReturnValue(NO_PARTS)
})

const chat = (answer: string) =>
  messagesMock.mockReturnValue({
    status: "Exhausted",
    loadMore: vi.fn(),
    results: [
      { id: "u1", role: "user", text: "How much can I borrow?", _creationTime: 1, status: "success", order: 0, stepOrder: 0 },
      { id: "a1", role: "assistant", text: answer, _creationTime: 2, status: "success", order: 0, stepOrder: 1 },
    ],
  })

describe("Ask AI follow-up reply", () => {
  it("splits the last arrow line off the answer", () => {
    expect(splitAskAIFollowUp("You can borrow $1,200.\n→ What if ETH falls 30%?")).toEqual({
      text: "You can borrow $1,200.",
      followUp: "What if ETH falls 30%?",
    })
    expect(splitAskAIFollowUp("You can borrow $1,200.\n-> \"Borrow 500 USDC\"").followUp).toBe("Borrow 500 USDC")
    expect(splitAskAIFollowUp("Gas is separate. → How much would a $1,000 swap cost?")).toEqual({ text: "Gas is separate.", followUp: "How much would a $1,000 swap cost?" })
    expect(splitAskAIFollowUp("A → B is the route.")).toEqual({ text: "A → B is the route.", followUp: null })
    // Mid-stream, a started arrow line is already hidden.
    expect(splitAskAIFollowUp("You can borrow $1,200.\n→").text).toBe("You can borrow $1,200.")
  })

  it("shows the answer without the line, and the line as a button", async () => {
    chat("You can borrow about $1,200 more.\n→ What if ETH falls 30%?")
    render(<AskAIPageClient />)
    const button = await screen.findByTestId("ask-ai-follow-up")
    expect(button).toHaveTextContent("What if ETH falls 30%?")
    expect(screen.queryByText(/→/)).toBeNull()
  })

  it("the status row names the model stored with the answer", async () => {
    chat("You can borrow about $1,200 more.")
    partsMock.mockReturnValue([{ messageId: "a1", parts: { model: "gpt-6-luna-test" } }])
    render(<AskAIPageClient />)
    expect(await screen.findByTestId("ask-ai-status-row")).toHaveTextContent("gpt-6-luna-test")
  })
})
