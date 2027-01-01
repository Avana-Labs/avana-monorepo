import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ThreadMessage } from "@assistant-ui/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Stop: the answer reads a calm "Stopped" with Retry (not a red error), and Retry asks the stopped question again.
// Copy never throws when the browser refuses the clipboard.
// One array for every other query: a new one each render would re-run the page's effects without end.
// `parts`: the chat's saved parts, unread (undefined) unless a test gives them.
const queue = vi.hoisted(() => ({ rows: [] as unknown[], none: [] as unknown[], parts: undefined as unknown[] | undefined }))
const mutation = vi.hoisted(() => vi.fn(async (_args?: unknown) => ({ threadId: "thread-test", title: "New Chat" })))
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip" ? queue.none : getFunctionName(query) === "askAI:turnQueue" ? queue.rows : getFunctionName(query) === "askAI:messageParts" ? queue.parts : queue.none,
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
import { preloadAskAIAnswerParts } from "../components/ask-ai-lazy"

await preloadAskAIAnswerParts()

beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  window.localStorage.clear()
  queue.rows = queue.none
  queue.parts = undefined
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

  it("keeps the words written before Stop and the question beside Stopped", () => {
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health factor is", status: "failed" })
    render(<AskAIPageClient />)
    expect(screen.getByTestId("ask-ai-stopped-note")).toHaveTextContent("Stopped")
    expect(screen.getByText(/Your health factor is/)).toBeInTheDocument()
    expect(screen.getByText("What is my health factor?")).toBeInTheDocument()
  })
})

describe("the thread follows new content", () => {
  const viewportOf = () => {
    const viewport = screen.getByText("What is my health factor?").closest(".overflow-y-auto") as HTMLElement
    const box = { scrollHeight: 2000, clientHeight: 500 }
    Object.defineProperty(viewport, "scrollHeight", { configurable: true, get: () => box.scrollHeight })
    Object.defineProperty(viewport, "clientHeight", { configurable: true, get: () => box.clientHeight })
    const scrollTo = (top: number) => {
      viewport.scrollTop = top
      fireEvent.scroll(viewport)
    }
    return { viewport, box, scrollTo }
  }

  it("a card landing below keeps it at the end; scrolling up lets go", () => {
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    const { box, scrollTo } = viewportOf()
    scrollTo(1500)
    expect(screen.queryByTestId("ask-ai-scroll-to-latest")).toBeNull()
    // A new card makes the page taller: still following, no ↓.
    box.scrollHeight = 2600
    scrollTo(1500)
    expect(screen.queryByTestId("ask-ai-scroll-to-latest")).toBeNull()
    // The reader scrolls up: the thread stays where they are.
    scrollTo(900)
    const down = screen.getByTestId("ask-ai-scroll-to-latest")
    expect(down).toBeInTheDocument()
    // From 768px: a flat 32 px circle, #fcfcfc with a thin edge, its 20 px arrow 24 px above the input.
    expect(down).toHaveClass("-top-14", "md:size-8", "md:bg-[#fcfcfc]", "md:border-black/10", "md:shadow-none")
    expect(down.querySelectorAll("svg")).toHaveLength(1)
    expect(down.querySelector("svg")).toHaveClass("size-5")
  })

  it("a wheel up lets go even while the page grows", () => {
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    const { viewport, box, scrollTo } = viewportOf()
    scrollTo(1500)
    fireEvent.wheel(viewport, { deltaY: -120 })
    box.scrollHeight = 2400
    scrollTo(1300)
    expect(screen.getByTestId("ask-ai-scroll-to-latest")).toBeInTheDocument()
  })
})

describe("an answer marked helpful", () => {
  it("shows the thumb pressed, saves it, and is still pressed after a reload while the server's copy is read", async () => {
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    const thumb = screen.getByRole("button", { name: "Mark answer as helpful" })
    expect(thumb).toHaveAttribute("aria-pressed", "false")
    await act(async () => fireEvent.click(thumb))
    expect(thumb).toHaveAttribute("aria-pressed", "true")
    expect(mutation).toHaveBeenCalledWith({ threadId: "thread-test", messageId: "a1", categories: ["Helpful"] })
    cleanup()
    render(<AskAIPageClient />)
    expect(screen.getByRole("button", { name: "Mark answer as helpful" })).toHaveAttribute("aria-pressed", "true")
  })

  it("lets go of the pressed thumb when the server refuses it", async () => {
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    mutation.mockRejectedValueOnce(new Error("refused"))
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Mark answer as helpful" })))
    expect(screen.getByRole("button", { name: "Mark answer as helpful" })).toHaveAttribute("aria-pressed", "false")
  })

  it("shows the thumb the server keeps, on a device that never pressed it", () => {
    queue.parts = [{ messageId: "a1", parts: {}, feedback: "helpful" }]
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    expect(screen.getByRole("button", { name: "Mark answer as helpful" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Report a problem with this answer" })).toHaveAttribute("aria-pressed", "false")
  })

  it("shows a reported answer's thumbs down, and no thumbs up this device once kept", () => {
    window.localStorage.setItem("avana.ask-ai.helpful", JSON.stringify(["a1"]))
    queue.parts = [{ messageId: "a1", parts: {}, feedback: "reported" }]
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    expect(screen.getByRole("button", { name: "Mark answer as helpful" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Report a problem with this answer" })).toHaveAttribute("aria-pressed", "true")
    expect(window.localStorage.getItem("avana.ask-ai.helpful")).toBe("[]")
  })

  it("thumbs down sends the report on one click, with no form", async () => {
    queue.parts = [{ messageId: "a1", parts: {} }]
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    const down = screen.getByRole("button", { name: "Report a problem with this answer" })
    await act(async () => fireEvent.click(down))
    expect(mutation).toHaveBeenCalledWith(expect.objectContaining({ messageId: "a1", categories: ["Not helpful"] }))
    expect(down).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByText("What went wrong?")).toBeNull()
    // Pressed again: nothing more is sent.
    mutation.mockClear()
    await act(async () => fireEvent.click(down))
    expect(mutation).not.toHaveBeenCalled()
  })

  it("the composer reads one placeholder", () => {
    asked({ text: "Your health factor is 2.1.", status: "success" })
    render(<AskAIPageClient />)
    expect(screen.getByRole("textbox", { name: "Ask Avana a question" })).toHaveAttribute("placeholder", "Ask Avana")
  })
})
