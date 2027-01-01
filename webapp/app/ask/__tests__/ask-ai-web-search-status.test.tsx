import { cleanup, render, screen } from "@testing-library/react"
import type { ThreadMessage } from "@assistant-ui/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// While the model searches the web, the status line above the answer reads "Searching the web", then goes back to
// thinking. The running turn's plan row says when (the streamed answer only shows the search once it is over).
const queue = vi.hoisted(() => ({ rows: [] as unknown[], none: [] as unknown[] }))
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? queue.none : getFunctionName(query) === "askAI:turnQueue" ? queue.rows : getFunctionName(query) === "askAI:messageParts" ? undefined : queue.none,
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-web", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => async () => ({ threadId: "thread-web", title: "New Chat" }),
}))
const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))

import { AskAIPageClient } from "../ask-ai-page-client"
import { AskAIToolActivity, searchesWebNow, withWebSearchStatus } from "../components/ask-ai-tool-activity"
import { preloadAskAIAnswerParts } from "../components/ask-ai-lazy"

await preloadAskAIAnswerParts()

beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-web"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  window.localStorage.clear()
  queue.rows = queue.none
  messagesMock.mockReset()
})

const QUESTION = "What's the latest news about Aave V4?"
const running = (plan?: unknown) => {
  // Asked just now, so the thinking line has not moved on to its later words.
  const now = Date.now()
  queue.rows = [{ id: "turn_web", promptMessageId: "u1", prompt: QUESTION, status: "running", ...(plan ? { plan } : {}) }]
  messagesMock.mockReturnValue({
    status: "Exhausted",
    loadMore: vi.fn(),
    results: [
      { id: "u1", role: "user", text: QUESTION, _creationTime: now - 2, status: "success" },
      { id: "a1", role: "assistant", text: "", parts: [], _creationTime: now - 1, status: "streaming" },
    ],
  })
}

describe("the status line while the model searches the web", () => {
  it("reads Searching the web while the search runs", async () => {
    running([{ tool: "web_search" }])
    render(<AskAIPageClient />)
    expect(await screen.findByText("Searching the web")).toBeInTheDocument()
    expect(screen.queryByText("Thinking…")).toBeNull()
  })

  it("goes back to thinking once the search is done", async () => {
    running([{ tool: "web_search", done: true }])
    render(<AskAIPageClient />)
    expect(await screen.findByText("Thinking…")).toBeInTheDocument()
    expect(screen.queryByText("Searching the web")).toBeNull()
  })

  it("a backend that never says so shows thinking, as before", async () => {
    running()
    render(<AskAIPageClient />)
    expect(await screen.findByText("Thinking…")).toBeInTheDocument()
    expect(screen.queryByText("Searching the web")).toBeNull()
  })

  it("marks only the running answer, and only while a web step is not done", () => {
    const messages = [
      { id: "u1", role: "user", content: [] },
      { id: "a1", role: "assistant", content: [], status: { type: "running" }, metadata: { custom: { renderKey: "k" } } },
    ] as unknown as ThreadMessage[]
    const marked = withWebSearchStatus(messages, "u1", [{ tool: "web_search" }])
    expect(marked[1]!.metadata?.custom).toEqual({ renderKey: "k", searchingWeb: true })
    expect(withWebSearchStatus(messages, "u1", [{ tool: "web_search", done: true }])).toBe(messages)
    expect(withWebSearchStatus(messages, "u1", undefined)).toBe(messages)
    expect(withWebSearchStatus(messages, undefined, [{ tool: "web_search" }])).toBe(messages)
    const finished = [messages[0], { ...messages[1], status: { type: "complete", reason: "stop" } }] as unknown as ThreadMessage[]
    expect(withWebSearchStatus(finished, "u1", [{ tool: "web_search" }])).toBe(finished)
    expect(searchesWebNow([{ tool: "read_portfolio" }])).toBe(false)
    expect(searchesWebNow("web_search")).toBe(false)
  })

  it("a web step the answer streams while it runs reads Searching the web, then Used 1 tool", () => {
    const { rerender } = render(<AskAIToolActivity steps={[{ id: "ws", name: "web_search", state: "running" }]} streaming />)
    expect(screen.getByRole("button", { name: "Searching the web" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Searching the web" }).querySelector(".shimmer")).not.toBeNull()
    rerender(<AskAIToolActivity steps={[{ id: "ws", name: "web_search", state: "done" }]} streaming={false} />)
    expect(screen.getByRole("button", { name: "Used 1 tool" }).querySelector(".shimmer")).toBeNull()
    expect(screen.getByText("Searched the web")).toBeInTheDocument()
    rerender(<AskAIToolActivity steps={[{ id: "rp", name: "read_portfolio", state: "running" }]} streaming />)
    expect(screen.getByRole("button", { name: "Using tools…" })).toBeInTheDocument()
  })
})
