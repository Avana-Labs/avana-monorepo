import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { ThreadMessage } from "@assistant-ui/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// Stop: the answer reads a quiet "You stopped" with Resume (not a red error), and Resume goes on with the same answer.
// Copy never throws when the browser refuses the clipboard.
// One array for every other query: a new one each render would re-run the page's effects without end.
// `parts`: the chat's saved parts, unread (undefined) unless a test gives them.
// `quota`: the day's count as the backend sends it, with the send shape that says what it takes (6: Resume).
const queue = vi.hoisted(() => ({ rows: [] as unknown[], none: [] as unknown[], parts: undefined as unknown[] | undefined, quota: undefined as unknown }))
const mutation = vi.hoisted(() => vi.fn(async (_args?: unknown) => ({ threadId: "thread-test", title: "New Chat" })))
// Which backend function each mutation call went to, in order; one stable function per name, as Convex gives.
const sent = vi.hoisted(() => ({ calls: [] as Array<[string, unknown]>, fns: new Map<string, (args?: unknown) => Promise<unknown>>() }))
vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => ({
  useAction: () => async () => ({ text: "Done" }),
  useQuery: (query: Parameters<typeof getFunctionName>[0], args: unknown) =>
    args === "skip"
      ? queue.none
      : getFunctionName(query) === "askAI:turnQueue"
        ? queue.rows
        : getFunctionName(query) === "askAI:messageParts"
          ? queue.parts
          : getFunctionName(query) === "askAI:quota" && queue.quota
            ? queue.quota
            : queue.none,
  usePaginatedQuery: () => ({
    results: [{ threadId: "thread-test", title: "T", status: "active", updatedAt: 1 }],
    status: "Exhausted",
    loadMore: vi.fn(),
  }),
  useMutation: (fn: Parameters<typeof getFunctionName>[0]) => {
    const name = getFunctionName(fn)
    if (!sent.fns.has(name))
      sent.fns.set(name, (args?: unknown) => {
        sent.calls.push([name, args])
        return mutation(args)
      })
    return sent.fns.get(name)
  },
}))
const messagesMock = vi.fn()
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => messagesMock() }))

import { AskAIPageClient, markResumingAnswer, markStoppedAnswer } from "../ask-ai-page-client"
import { preloadAskAIAnswerParts } from "../components/ask-ai-lazy"
import { stoppedAnswerIn, stoppedQuestionsIn, withoutRemovedQuestions } from "../ask-ai-stopped-turn"

await preloadAskAIAnswerParts()

beforeEach(() => window.sessionStorage.setItem("avana.ask-ai.active-thread", "thread-test"))
afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
  window.localStorage.clear()
  queue.rows = queue.none
  queue.parts = undefined
  queue.quota = undefined
  mutation.mockClear()
  sent.calls = []
  messagesMock.mockReset()
})

const RESUME_BACKEND = { used: 1, limit: 50, resetsAt: Date.now() + 86_400_000, tokensUsed: 0, pausedUntil: null, sendShape: 6 }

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

  it("reads a quiet You stopped with Resume, not a red error", () => {
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health", status: "failed" })
    render(<AskAIPageClient />)
    const note = screen.getByTestId("ask-ai-stopped-note")
    // 14 px in the muted grey, so it reads in light and dark alike.
    expect(note).toHaveClass("text-[14px]", "text-muted-foreground")
    expect(screen.getByText("You stopped")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(screen.queryByText("Stopped")).toBeNull()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    expect(screen.queryByText("The response stopped")).not.toBeInTheDocument()
  })

  it("Resume goes on with the same answer: no question asked again, no new bubble", async () => {
    queue.quota = RESUME_BACKEND
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health", status: "failed" })
    render(<AskAIPageClient />)
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Resume" })))
    expect(sent.calls).toEqual([["askAI:resumeStoppedTurn", { turnId: "turn_stopped" }]])
    expect(screen.getAllByText("What is my health factor?")).toHaveLength(1)
  })

  it("a backend without Resume yet asks the stopped question again, as Retry did, and never calls it", async () => {
    queue.quota = { ...RESUME_BACKEND, sendShape: 5 }
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health", status: "failed" })
    render(<AskAIPageClient />)
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Resume" })))
    expect(sent.calls).toEqual([["askAI:retryFailedTurn", { turnId: "turn_stopped" }]])
  })

  it("a Resume the server refuses asks the stopped question again, as Retry did", async () => {
    queue.quota = RESUME_BACKEND
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health", status: "failed" })
    render(<AskAIPageClient />)
    mutation.mockRejectedValueOnce(new Error("Could not find public function for 'askAI:resumeStoppedTurn'"))
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Resume" })))
    expect(sent.calls).toEqual([
      ["askAI:resumeStoppedTurn", { turnId: "turn_stopped" }],
      ["askAI:retryFailedTurn", { turnId: "turn_stopped" }],
    ])
  })

  it("only the chat's last answer has Resume", () => {
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "What is my health factor?", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "Your health", _creationTime: 2, status: "failed" },
        { id: "u2", role: "user", text: "And my debt?", _creationTime: 3, status: "success" },
        { id: "a2", role: "assistant", text: "Your debt is $120.", _creationTime: 4, status: "success" },
      ],
    })
    render(<AskAIPageClient />)
    expect(screen.getByText("You stopped")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull()
  })

  it("a later question taken out of the queue leaves the stopped answer its You stopped, never the red note", () => {
    // The queue names the removed question (cancelled, never begun) as its last cancelled turn.
    queue.rows = [{ id: "turn_removed", promptMessageId: "u2", prompt: "And my debt?", status: "cancelled" }]
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "What is my health factor?", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "Your health", _creationTime: 2, status: "failed" },
        { id: "u2", role: "user", text: "And my debt?", _creationTime: 3, status: "success" },
      ],
    })
    render(<AskAIPageClient />)
    expect(screen.getByText("You stopped")).toBeInTheDocument()
    expect(screen.queryByText("The response stopped")).toBeNull()
  })

  it("every answer stopped with Stop reads You stopped, not only the last one the queue names", () => {
    // Two answers stopped in one chat: the server's queue names only the later stopped turn (Resume goes on from it).
    queue.rows = [{ id: "turn_later", promptMessageId: "u2", prompt: "And my debt?", status: "cancelled" }]
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u1", role: "user", text: "What is my health factor?", _creationTime: 1, status: "success" },
        { id: "a1", role: "assistant", text: "Your health", _creationTime: 2, status: "failed" },
        { id: "u2", role: "user", text: "And my debt?", _creationTime: 3, status: "success" },
        { id: "a2", role: "assistant", text: "Your debt", _creationTime: 4, status: "failed" },
      ],
    })
    render(<AskAIPageClient />)
    expect(screen.getAllByText("You stopped")).toHaveLength(2)
    expect(screen.queryByText("The response stopped")).toBeNull()
    // Resume only under the last one.
    expect(screen.getAllByRole("button", { name: "Resume" })).toHaveLength(1)
  })

  it("keeps You stopped while a new question is answered, also on a page opened meanwhile", () => {
    const answering = () => {
      queue.rows = [
        { id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" },
        { id: "turn_new", promptMessageId: "u2", prompt: "And my debt?", status: "running" },
      ]
      messagesMock.mockReturnValue({
        status: "Exhausted",
        loadMore: vi.fn(),
        results: [
          { id: "u1", role: "user", text: "What is my health factor?", _creationTime: 1, status: "success" },
          { id: "a1", role: "assistant", text: "Your health", _creationTime: 2, status: "failed" },
          { id: "u2", role: "user", text: "And my debt?", _creationTime: 3, status: "success" },
          { id: "a2", role: "assistant", text: "Your debt", _creationTime: 4, status: "streaming" },
        ],
      })
    }
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health", status: "failed" })
    const { rerender } = render(<AskAIPageClient />)
    expect(screen.getByText("You stopped")).toBeInTheDocument()
    answering()
    rerender(<AskAIPageClient />)
    expect(screen.getByText("You stopped")).toBeInTheDocument()
    expect(screen.queryByText("The response stopped")).toBeNull()
    // A page opened while the new answer is written, with no queue row naming the stopped turn, reads the same.
    cleanup()
    answering()
    queue.rows = [{ id: "turn_new", promptMessageId: "u2", prompt: "And my debt?", status: "running" }]
    render(<AskAIPageClient />)
    expect(screen.getByText("You stopped")).toBeInTheDocument()
    expect(screen.queryByText("The response stopped")).toBeNull()
  })

  it("finds every answer cut short, except one in line, being written or failed", () => {
    const msg = (id: string, role: "user" | "assistant", status?: "incomplete" | "complete" | "running") =>
      ({ id, role, content: [{ type: "text", text: id }], ...(status ? { status: { type: status } } : {}) }) as unknown as ThreadMessage
    const thread = [
      msg("u1", "user"),
      msg("a1", "assistant", "incomplete"),
      msg("u2", "user"),
      msg("a2", "assistant", "complete"),
      msg("u3", "user"),
      msg("a3", "assistant", "incomplete"),
      msg("u4", "user"),
      msg("a4", "assistant", "running"),
      msg("u5", "user"),
    ]
    expect(stoppedQuestionsIn(thread, undefined)).toEqual(["u1", "u3"])
    expect(stoppedQuestionsIn(thread, [{ promptMessageId: "u3", prompt: "u3", status: "cancelled" }])).toEqual(["u1", "u3"])
    // Resumed or asked again (in line, being written), or failed: its own note, not "You stopped".
    for (const status of ["queued", "running", "failed"])
      expect(stoppedQuestionsIn(thread, [{ promptMessageId: "u1", prompt: "u1", status }])).toEqual(["u3"])
  })

  it("finds the stopped answer past questions taken out of the queue, and never marks a failed or whole answer", () => {
    const msg = (id: string, role: "user" | "assistant", status?: "incomplete" | "complete") =>
      ({ id, role, content: [{ type: "text", text: id }], ...(status ? { status: { type: status } } : {}) }) as unknown as ThreadMessage
    const thread = [msg("u1", "user"), msg("a1", "assistant", "incomplete"), msg("u2", "user")]
    const removed = { id: "t2", promptMessageId: "u2", prompt: "u2", status: "cancelled" }
    // The queue's stopped turn with its reply is the stopped answer, as it always was.
    const stopped = { id: "t1", promptMessageId: "u1", prompt: "u1", status: "cancelled" }
    expect(stoppedAnswerIn(thread.slice(0, 2), [stopped])).toEqual({ turn: stopped, promptMessageId: "u1", prompt: "u1" })
    // A removed question has no reply: the answer cut short before it is the stopped one, asked again on Resume.
    expect(stoppedAnswerIn(thread, [removed])).toEqual({ turn: null, promptMessageId: "u1", prompt: "u1" })
    // That answer's turn failed: it keeps its error and Retry.
    expect(stoppedAnswerIn(thread, [{ id: "t1", promptMessageId: "u1", prompt: "u1", status: "failed" }, removed])).toBeNull()
    // The answer before it is whole: nothing reads as stopped.
    expect(stoppedAnswerIn([msg("u1", "user"), msg("a1", "assistant", "complete"), msg("u2", "user")], [removed])).toBeNull()
    expect(stoppedAnswerIn(thread, [])).toBeNull()
    expect(stoppedAnswerIn(thread, undefined)).toBeNull()
  })

  it("leaves a question taken out of the queue out of the chat, so the stopped answer above it is the last one", () => {
    const msg = (id: string, role: "user" | "assistant") => ({ id, role, content: [{ type: "text", text: id }] }) as unknown as ThreadMessage
    const thread = [msg("u1", "user"), msg("a1", "assistant"), msg("u2", "user")]
    const queue = [
      { id: "t1", promptMessageId: "u1", prompt: "u1", status: "cancelled" },
      { id: "t2", promptMessageId: "u2", prompt: "u2", status: "removed" },
    ]
    expect(withoutRemovedQuestions(thread, queue).map((message) => message.id)).toEqual(["u1", "a1"])
    // Nothing removed: the chat as it is.
    expect(withoutRemovedQuestions(thread, queue.slice(0, 1))).toBe(thread)
    expect(withoutRemovedQuestions(thread, undefined)).toBe(thread)
  })

  it("while Resume goes on, the words so far read as the answer being written", () => {
    // Its own ids: a reply being written keeps where its reveal stood, which would carry over to the other tests' a1.
    queue.rows = [{ id: "turn_resumed", promptMessageId: "u9", prompt: "What is my debt?", status: "queued", resuming: true }]
    messagesMock.mockReturnValue({
      status: "Exhausted",
      loadMore: vi.fn(),
      results: [
        { id: "u9", role: "user", text: "What is my debt?", _creationTime: 1, status: "success" },
        { id: "a9", role: "assistant", text: "Your debt is", _creationTime: 2, status: "failed" },
      ],
    })
    render(<AskAIPageClient />)
    expect(screen.queryByTestId("ask-ai-stopped-note")).toBeNull()
    expect(screen.queryByText("The response stopped")).toBeNull()
    const messages = [
      { id: "u1", role: "user" },
      { id: "a1", role: "assistant", status: { type: "incomplete", reason: "error" } },
    ] as unknown as ThreadMessage[]
    expect(markResumingAnswer(messages, "u1").map((message) => ("status" in message ? message.status : undefined))).toEqual([undefined, { type: "running" }])
    expect(markResumingAnswer(messages, undefined)).toBe(messages)
  })

  it("keeps the words written before Stop and the question beside the note", () => {
    queue.rows = [{ id: "turn_stopped", promptMessageId: "u1", prompt: "What is my health factor?", status: "cancelled" }]
    asked({ text: "Your health factor is", status: "failed" })
    render(<AskAIPageClient />)
    expect(screen.getByText("You stopped")).toBeInTheDocument()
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

describe("the chat under the input", () => {
  it("is its own layer, so no token icon in an answer draws over the input", () => {
    asked({ text: "GHO earns more than USDC.", status: "success" })
    render(<AskAIPageClient />)
    const list = screen.getByTestId("ask-ai-message-list")
    expect(list).toHaveClass("isolate")
    const token = within(list).getAllByTestId("ask-ai-token")[0]!
    // The pair's raised first icon stays inside the pair too.
    expect(token.querySelector("[aria-hidden]")).toHaveClass("isolate")
    // The input comes after the chat, outside its layer.
    const input = screen.getByRole("textbox", { name: "Ask Avana a question" })
    expect(list.contains(input)).toBe(false)
    expect(list.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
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
