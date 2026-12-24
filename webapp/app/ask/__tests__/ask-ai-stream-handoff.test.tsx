import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

// A streamed reply is listed as `stream:<id>` while it streams and under its saved message id once it is saved; its
// key stays the same. The reply on screen must stay mounted through that switch, or the words still playing out
// land all at once ("the answer just comes out").
vi.mock("../components/ask-ai-side-panel", () => ({
  AskAISidePanel: () => null,
  AskAIPositionChip: () => null,
  AskAISettingsMenu: () => null,
  ASK_AI_COMPOSE_EVENT: "ask-ai:compose",
  ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings",
}))
// One array for every read: a new one per render reads as new data and renders again, without end.
const { emptyQuery, mutate } = vi.hoisted(() => ({
  emptyQuery: [] as never[],
  mutate: async () => ({ threadId: "thread-test", title: "New Chat" }),
}))
vi.mock("convex/react", () => ({
  useAction: () => mutate,
  useQuery: () => emptyQuery,
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: () => mutate,
}))

const messagesMock = vi.fn()
const smoothTextMounts = vi.hoisted(() => ({ count: 0 }))
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))
vi.mock("../components/ask-ai-reveal", async () => {
  const { useState } = await import("react")
  return {
    settleMarkdown: (text: string) => text,
    useRevealedText: (text: string) => {
      useState(() => (smoothTextMounts.count += 1))
      return [text, false]
    },
  }
})

import { AskAIPageClient } from "../ask-ai-page-client"
import { preloadAskAIAnswerParts } from "../components/ask-ai-lazy"

// Fetched ahead in the app; the tests draw the loaded parts.
await preloadAskAIAnswerParts()

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: vi.fn() })
})

afterEach(() => {
  cleanup()
  messagesMock.mockReset()
  smoothTextMounts.count = 0
})

const question = { id: "u1", key: "thread-test-1-0", role: "user", text: "How does Avana work?", _creationTime: 1, status: "success" }

describe("Ask AI streamed reply hand-off", () => {
  it("keeps the same reply mounted when the stream is saved under its message id", () => {
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        question,
        { id: "stream:s1", key: "thread-test-1-1", role: "assistant", text: "Avana lends against", _creationTime: 2, status: "streaming" },
      ],
    })
    window.history.replaceState(null, "", "/ask?chat=thread-test")
    const { rerender } = render(<AskAIPageClient />)
    // The reply being written holds each word in its own node, so it is read as the text of the page.
    expect(document.body).toHaveTextContent("Avana lends against")
    const mountsWhileStreaming = smoothTextMounts.count

    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        question,
        { id: "a1", key: "thread-test-1-1", role: "assistant", text: "Avana lends against AMM liquidity.", _creationTime: 2, status: "success" },
      ],
    })
    rerender(<AskAIPageClient />)

    expect(document.body).toHaveTextContent("Avana lends against AMM liquidity.")
    expect(smoothTextMounts.count).toBe(mountsWhileStreaming)
  })
})
