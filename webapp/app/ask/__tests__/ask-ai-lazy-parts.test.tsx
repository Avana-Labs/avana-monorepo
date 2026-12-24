import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"

// The code that draws an answer is not in the page's first load: an opened chat shows its skeleton until it is here.
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
const { none, mutate } = vi.hoisted(() => ({ none: [] as never[], mutate: async () => null }))
vi.mock("convex/react", () => ({
  useQuery: () => none,
  usePaginatedQuery: () => ({ results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }], status: "Exhausted", loadMore: vi.fn() }),
  useMutation: () => mutate,
}))
const { messages } = vi.hoisted(() => ({
  messages: {
    status: "Exhausted",
    loadMore: () => undefined,
    results: [
      { id: "u1", key: "1", role: "user", text: "How does Avana work?", _creationTime: 1, status: "success" },
      { id: "a1", key: "2", role: "assistant", text: "Avana **lends** against LPs.", _creationTime: 2, status: "success" },
    ],
  },
}))
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messages }))
let arrive: () => void = () => undefined
const markdownHere = new Promise<void>((resolve) => (arrive = () => resolve()))
vi.mock("../components/ask-ai-markdown", async (original) => {
  await markdownHere
  return await original<typeof import("../components/ask-ai-markdown")>()
})

import { AskAIPageClient } from "../ask-ai-page-client"

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: vi.fn() })
})
beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(cleanup)

it("keeps an opened chat's skeleton until its answers can be drawn, then draws them whole", async () => {
  render(<AskAIPageClient />)
  expect(screen.getByTestId("ask-ai-thread-skeleton")).toBeInTheDocument()
  // Neither half a chat nor raw markdown shows first.
  expect(screen.queryByText("How does Avana work?")).not.toBeInTheDocument()
  arrive()
  await vi.waitFor(() => expect(screen.queryByTestId("ask-ai-thread-skeleton")).not.toBeInTheDocument(), 10_000)
  await act(async () => undefined)
  expect(screen.getByText("How does Avana work?")).toBeInTheDocument()
  expect(screen.getByText("lends").tagName).toBe("STRONG")
  // Its code here, the next chat opens with no skeleton at all.
  cleanup()
  render(<AskAIPageClient />)
  expect(screen.queryByTestId("ask-ai-thread-skeleton")).not.toBeInTheDocument()
  expect(screen.getByText("lends")).toBeInTheDocument()
})
