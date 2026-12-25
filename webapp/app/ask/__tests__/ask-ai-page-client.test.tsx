import { cleanup } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { askActiveThreadKey, resetAskLandingForTests, storedActiveThread } from "../ask-ai-page-client"

vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
const threadListStatus = vi.hoisted(() => ({ value: "Exhausted" }))
/** The reads the page must not wait for: the quota, the profile and the archived chats. */
const sideReads = vi.hoisted(() => ({ answered: true }))

vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: (_query: unknown, args: unknown) =>
    args === "skip" || !sideReads.answered ? undefined : { used: 0, limit: 20, resetsAt: Date.now() + 60_000 },
  usePaginatedQuery: (_query: unknown, args: { status: string }) => ({
    results: [],
    status: args.status === "archived" && !sideReads.answered ? "LoadingFirstPage" : threadListStatus.value,
    loadMore: vi.fn(),
  }),
  useMutation: () => async () => ({ threadId: "thread-test", title: "New Chat" }),
}))

vi.mock("@convex-dev/agent/react", () => ({
  useUIMessages: () => ({ results: [], status: "Exhausted", loadMore: vi.fn() }),
}))

afterEach(() => {
  cleanup()
  threadListStatus.value = "Exhausted"
  sideReads.answered = true
  window.sessionStorage.clear()
})

// A reload of /ask reopened the last chat in Sandbox and opened a new one on Sepolia, and the one saved
// chat served both networks. A reload opening a new chat is the rule ("reload new chat").
describe("the chat a tab reopens", () => {
  const landing = (type: string, url = "http://localhost:3220/ask") =>
    vi.spyOn(window.performance, "getEntriesByType").mockReturnValue([{ type, name: url } as unknown as PerformanceEntry])
  // Each case is a fresh page load: the tests above mounted the page in this one.
  beforeEach(() => resetAskLandingForTests())
  afterEach(() => vi.restoreAllMocks())

  it("a return to Ask AI inside the app reopens that network's own chat, never the other's", () => {
    landing("navigate", "http://localhost:3220/earn")
    window.sessionStorage.setItem(askActiveThreadKey("sandbox"), "t-sandbox")
    window.sessionStorage.setItem(askActiveThreadKey("sepolia"), "t-sepolia")
    expect(storedActiveThread("sandbox")).toBe("t-sandbox")
    expect(storedActiveThread("sepolia")).toBe("t-sepolia")
  })
})
