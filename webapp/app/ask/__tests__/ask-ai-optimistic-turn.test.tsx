import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

const enqueue = vi.fn()
const emptyQuery: never[] = []
const messagesMock = vi.fn(() => ({ results: emptyQuery, status: "Exhausted", loadMore: vi.fn() }))

vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useQuery: () => emptyQuery,
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "New Chat", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => enqueue,
}))

vi.mock("@convex-dev/agent/react", () => ({
  useUIMessages: () => messagesMock(),
}))

import { AskAIPageClient } from "../ask-ai-page-client"

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: vi.fn() })
})

afterEach(() => {
  cleanup()
  enqueue.mockClear()
  messagesMock.mockReset()
  messagesMock.mockReturnValue({ results: emptyQuery, status: "Exhausted", loadMore: vi.fn() })
})

describe("Ask AI optimistic turn", () => {

  it("submits immediately from a new draft thread without creating an empty server thread first", async () => {
    let resolveEnqueue!: (value: { turnId: string; promptMessageId: string }) => void
    enqueue
      .mockImplementationOnce(async () => ({ threadId: "thread-new", title: "New Chat" }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveEnqueue = resolve
          }),
      )
    render(<AskAIPageClient />)

    // The rail's New chat (the closed list's own row is the other).
    fireEvent.click(screen.getAllByRole("button", { name: "New chat" })[0]!)
    const composer = screen.getByLabelText("Ask Avana a question")
    fireEvent.change(composer, { target: { value: "Explain Avana liquidation" } })
    fireEvent.click(screen.getByRole("button", { name: "Send message" }))

    expect(screen.getByText("Explain Avana liquidation")).toBeInTheDocument()
    await waitFor(() => expect(enqueue).toHaveBeenCalledTimes(2))
    await act(async () => resolveEnqueue({ turnId: "turn-new", promptMessageId: "message-new" }))
  })
})
