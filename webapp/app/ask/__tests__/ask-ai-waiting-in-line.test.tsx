import { cleanup, render, screen } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

// While every place is taken a question waits in line, and its status line says to hold on: nothing is thinking yet.
const queue = vi.hoisted(() => ({ rows: [] as unknown[], none: [] as unknown[] }))
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args !== "skip" && getFunctionName(query) === "askAI:turnQueue" ? queue.rows : queue.none,
  usePaginatedQuery: () => ({ results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }], status: "Exhausted", loadMore: vi.fn() }),
  useMutation: () => vi.fn(),
}))
const asked = vi.hoisted(() => ({ results: [] as unknown[], status: "Exhausted", loadMore: () => undefined }))
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => asked }))

import { AskAIPageClient } from "../ask-ai-page-client"

beforeEach(() => {
  window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test")
  asked.results = [{ id: "u1", role: "user", text: "Which loop pays most?", _creationTime: Date.now(), status: "success" }]
})
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  queue.rows = queue.none
})

const turn = (state: object) => [{ id: "turn-1", clientRequestId: "r1", promptMessageId: "u1", prompt: "Which loop pays most?", ...state }]

it("says to hold on while the question waits in line, and thinks once it is being answered", () => {
  queue.rows = turn({ status: "queued", waiting: true })
  const page = render(<AskAIPageClient />)
  expect(screen.getByText("One moment.")).toBeInTheDocument()
  expect(screen.queryByText("Thinking…")).not.toBeInTheDocument()
  queue.rows = turn({ status: "running" })
  page.rerender(<AskAIPageClient />)
  expect(screen.getByText("Thinking…")).toBeInTheDocument()
  expect(screen.queryByText("One moment.")).not.toBeInTheDocument()
})
