import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ASK_AI_LIST_WAIT_MS, AskAIPageClient, resetAskLandingForTests, storedActiveThread } from "../ask-ai-page-client"
import { ASK_AI_HAS_CHATS_KEY } from "../components/ask-ai-skeleton"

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
  window.localStorage.clear()
  vi.useRealTimers()
})

// A signed-out Sepolia visit whose chat list never came sat on the loading view (grey Recents and panel) for good.
describe("a chat list that does not arrive", () => {
  it("opens the page after a short wait instead of the loading view forever", () => {
    vi.useFakeTimers()
    threadListStatus.value = "LoadingFirstPage"
    window.localStorage.setItem(ASK_AI_HAS_CHATS_KEY, "1")
    render(<AskAIPageClient />)
    expect(screen.queryByTestId("ask-ai-loading-body")).not.toBeNull()
    act(() => void vi.advanceTimersByTime(ASK_AI_LIST_WAIT_MS))
    expect(screen.queryByTestId("ask-ai-loading-body")).toBeNull()
    expect(screen.queryByText("No threads yet")).toBeNull()
  })
})

// One chat list on every network: the chat a tab had open stays open across a switch between Sandbox and Sepolia.
// A reload opening a new chat is the rule.
describe("the chat a tab reopens", () => {
  const landing = (type: string, url = "http://localhost:3220/ask") =>
    vi.spyOn(window.performance, "getEntriesByType").mockReturnValue([{ type, name: url } as unknown as PerformanceEntry])
  // Each case is a fresh page load: the tests above mounted the page in this one.
  beforeEach(() => resetAskLandingForTests())
  afterEach(() => vi.restoreAllMocks())

  it("a return to Ask AI inside the app reopens the one chat the tab had open, on either network", () => {
    landing("navigate", "http://localhost:3220/earn")
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "t-open")
    expect(storedActiveThread()).toBe("t-open")
  })

  it("reads the chat a page kept per network before the one list", () => {
    landing("navigate", "http://localhost:3220/earn")
    window.sessionStorage.setItem("avana.ask-ai.active-thread.sepolia", "t-older")
    expect(storedActiveThread()).toBe("t-older")
  })

  it("a reload of Ask AI opens a new chat", () => {
    landing("reload")
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "t-open")
    expect(storedActiveThread()).toBeNull()
  })
})
