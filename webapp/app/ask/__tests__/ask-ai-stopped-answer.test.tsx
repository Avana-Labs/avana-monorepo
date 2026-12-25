import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ThreadMessage } from "@assistant-ui/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Stop: the answer reads a calm "Stopped" with Retry (not a red error), and Retry asks the stopped question again.
// Copy never throws when the browser refuses the clipboard.
// One array for every other query: a new one each render would re-run the page's effects without end.
const queue = vi.hoisted(() => ({ rows: [] as unknown[], none: [] as unknown[] }))
const mutation = vi.hoisted(() => vi.fn(async (_args?: unknown) => ({ threadId: "thread-test", title: "New Chat" })))
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args !== "skip" && getFunctionName(query) === "askAI:turnQueue" ? queue.rows : queue.none,
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => mutation,
}))
const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))

import { AskAIPageClient, markStoppedAnswer } from "../ask-ai-page-client"

beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  queue.rows = queue.none
  mutation.mockClear()
  messagesMock.mockReset()
})

const asked = (assistant: Record<string, unknown>) =>
  messagesMock.mockReturnValue({
    status: "Exhausted",
    loadMore: vi.fn(),
    results: [
      { id: "u1", role: "user", text: "What is my health factor?", _creationTime: 1, status: "success" },
      { id: "a1", role: "assistant", _creationTime: 2, ...assistant },
    ],
  })

describe("a stopped answer", () => {
  it("marks only the stopped question's reply as stopped", () => {
    const messages = [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant", status: { type: "incomplete", reason: "error" } },
      { id: "u2", role: "user" },
      { id: "a2", role: "assistant", status: { type: "incomplete", reason: "error" } },
    ] as unknown as ThreadMessage[]
    const marked = markStoppedAnswer(messages, "u2")
    expect(marked.map((message) => ("status" in message ? message.status : undefined))).toEqual([
      undefined,
      { type: "incomplete", reason: "error" },
      undefined,
      { type: "incomplete", reason: "cancelled" },
    ])
    expect(markStoppedAnswer(messages, undefined)).toBe(messages)
  })

  it("reads Stopped with Retry, not a red error, and Retry asks the stopped question again", async () => {
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health", status: "failed" })
    render(<AskAIPageClient />)
    expect(screen.getByTestId("ask-ai-stopped-note")).toHaveTextContent("Stopped")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.queryByText("The response stopped")).not.toBeInTheDocument()
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })))
    expect(mutation).toHaveBeenCalledWith({ turnId: "turn_stopped" })
  })
})
