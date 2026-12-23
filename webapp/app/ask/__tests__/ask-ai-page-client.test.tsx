import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AskAIPageClient, askActiveThreadKey, resetAskLandingForTests, storedActiveThread } from "../ask-ai-page-client"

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

describe("AskAIPageClient", () => {
  it("renders the public empty state, with the model named under the input", () => {
    render(<AskAIPageClient />)

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^(Good morning!|Good afternoon!|Good evening!|Hello!)$/,
    )
    // No starter chips; the status row names the model (Josue, 23 Dec: "it's important for me that we see that").
    expect(screen.queryByRole("button", { name: /Positions: Analyze my positions/i })).not.toBeInTheDocument()
    expect(screen.getByTestId("ask-ai-status-row")).toHaveTextContent(/gpt-6-luna/i)
    // The + for files sits in the composer; voice shows only where the browser can listen (not in jsdom).
    expect(screen.getByRole("button", { name: "Attach file" })).toBeEnabled()
    // No messages-left count by Send (Josue, 22 Dec).
    expect(screen.queryByText(/left today/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /voice input/i })).not.toBeInTheDocument()
    // No length cap on the box (owner, 23 Dec: no limits but the day's messages).
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).not.toHaveAttribute("maxlength")
  })

  it("shows the welcome at once while the chat list loads, with no chat to reopen", () => {
    threadListStatus.value = "LoadingFirstPage"
    render(<AskAIPageClient />)

    expect(screen.getByRole("heading", { level: 1 })).toBeInTheDocument()
    expect(screen.queryByTestId("ask-ai-thread-skeleton")).not.toBeInTheDocument()
    // A guest's session exists by now (the Convex boundary): the live composer takes typing while the list loads (A8).
    expect(screen.queryByTestId("ask-ai-loading-body")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).toBeEnabled()
  })

  it("keeps the loading view while the list loads on a device that has chats, so it can reopen the last one", () => {
    threadListStatus.value = "LoadingFirstPage"
    window.localStorage.setItem("avana.ask-ai.has-chats", "1")
    render(<AskAIPageClient />)

    expect(screen.getByTestId("ask-ai-loading-body")).toBeInTheDocument()
    window.localStorage.clear()
  })

  it("lets a wallet without chats type before the quota, the profile and the archived chats answer", () => {
    sideReads.answered = false
    render(<AskAIPageClient />)

    expect(screen.queryByTestId("ask-ai-loading-body")).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).toBeEnabled()
  })

  it("reopening a stored chat shows the message skeleton with the composer at the bottom, no starter chips", () => {
    threadListStatus.value = "LoadingFirstPage"
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "t1")
    render(<AskAIPageClient />)

    expect(screen.getByTestId("ask-ai-thread-skeleton")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Positions: Analyze my positions/i })).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" }).closest(".mt-auto")).not.toBeNull()
  })

  it("shows no starter chips under the input, and the status row with the model (Josue, 23 Dec)", () => {
    render(<AskAIPageClient />)
    expect(screen.queryByTestId("ask-ai-starters")).toBeNull()
    const status = screen.getByTestId("ask-ai-status-row")
    expect(status).toHaveTextContent("gpt-6-luna")
  })

  it("hides and shows the right panel from its own toggle", async () => {
    const user = userEvent.setup()
    render(<AskAIPageClient />)
    const toggle = screen.getByTestId("ask-ai-panel-toggle")
    const pressed = toggle.getAttribute("aria-pressed")
    await user.click(toggle)
    expect(toggle.getAttribute("aria-pressed")).not.toBe(pressed)
  })

  it("hides and opens the thread sidebar", async () => {
    const user = userEvent.setup()
    render(<AskAIPageClient />)

    await user.click(screen.getByRole("button", { name: "Open sidebar" }))
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Hide sidebar" }))
    expect(screen.getByRole("button", { name: "Open sidebar" })).toBeInTheDocument()
  })

  it("opens a local draft thread without changing sidebar state", async () => {
    const user = userEvent.setup()
    render(<AskAIPageClient />)

    await user.click(screen.getByRole("button", { name: "Open sidebar" }))
    await user.click(screen.getByRole("button", { name: "New chat" }))
    expect(screen.getByRole("button", { name: "Hide sidebar" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /^(Good morning!|Good afternoon!|Good evening!|Hello!)$/,
    )
  })

  it("does not expose voice when the browser cannot record audio", () => {
    render(<AskAIPageClient />)

    expect(screen.queryByRole("button", { name: "Start voice input" })).not.toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).toHaveValue("")
  })
})

// 23 Dec review: a reload of /ask reopened the last chat in Sandbox and opened a new one on Sepolia, and the one saved
// chat served both networks. A reload opening a new chat is the owner's rule (run 11, "reload new chat").
describe("the chat a tab reopens", () => {
  const landing = (type: string, url = "http://localhost:3220/ask") =>
    vi.spyOn(window.performance, "getEntriesByType").mockReturnValue([{ type, name: url } as unknown as PerformanceEntry])
  // Each case is a fresh page load: the tests above mounted the page in this one.
  beforeEach(() => resetAskLandingForTests())
  afterEach(() => vi.restoreAllMocks())

  it.each(["sandbox", "sepolia"] as const)("a reload of /ask opens a new chat on %s, and a second mount in that load keeps it new", (network) => {
    landing("reload")
    window.sessionStorage.setItem(askActiveThreadKey("sandbox"), "t-sandbox")
    window.sessionStorage.setItem(askActiveThreadKey("sepolia"), "t-sepolia")
    window.sessionStorage.setItem("avana.ask-ai.active-thread", "t-legacy")
    expect(storedActiveThread(network)).toBeNull()
    expect(storedActiveThread(network)).toBeNull()
    expect(window.sessionStorage.length).toBe(0)
  })

  it("a return to Ask AI inside the app reopens that network's own chat, never the other's", () => {
    landing("navigate", "http://localhost:3220/earn")
    window.sessionStorage.setItem(askActiveThreadKey("sandbox"), "t-sandbox")
    window.sessionStorage.setItem(askActiveThreadKey("sepolia"), "t-sepolia")
    expect(storedActiveThread("sandbox")).toBe("t-sandbox")
    expect(storedActiveThread("sepolia")).toBe("t-sepolia")
  })

  it("Back to /ask reopens the chat", () => {
    landing("back_forward")
    window.sessionStorage.setItem(askActiveThreadKey("sepolia"), "t-sepolia")
    expect(storedActiveThread("sepolia")).toBe("t-sepolia")
  })
})
