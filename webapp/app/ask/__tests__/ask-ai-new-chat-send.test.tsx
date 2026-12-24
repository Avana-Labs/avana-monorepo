import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const calls = vi.hoisted(() => ({ quota: undefined as Record<string, unknown> | undefined, run: vi.fn() }))
const NONE: never[] = []

vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => {
  const mutations = new Map<string, (args: unknown) => unknown>()
  return {
    useQuery: (query: never) => (getFunctionName(query) === "askAI:quota" ? calls.quota : NONE),
    usePaginatedQuery: () => ({ results: NONE, status: "Exhausted", loadMore: vi.fn() }),
    useMutation: (mutation: never) => {
      const name = getFunctionName(mutation)
      if (!mutations.has(name)) mutations.set(name, (args) => calls.run(name, args))
      return mutations.get(name)
    },
  }
})
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: () => ({ results: NONE, status: "Exhausted", loadMore: vi.fn() }) }))

import { AskAIPageClient, retriesWithOlderShape } from "../ask-ai-page-client"

const QUOTA = { used: 0, limit: 50, resetsAt: Date.now() + 3_600_000, pausedUntil: null }
const names = () => calls.run.mock.calls.map(([name]) => name).filter((name) => name === "askAI:create" || name === "askAI:enqueueTurn")
const sent = () => calls.run.mock.calls.filter(([name]) => name === "askAI:enqueueTurn").map(([, args]) => args as Record<string, unknown>)
const send = (text: string) => {
  fireEvent.change(screen.getByLabelText("Ask Avana a question"), { target: { value: text } })
  fireEvent.keyDown(screen.getByLabelText("Ask Avana a question"), { key: "Enter" })
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: vi.fn() })
})
beforeEach(() => {
  calls.run.mockReset()
  window.sessionStorage.clear()
})
afterEach(cleanup)

describe("the first message of a new chat", () => {
  it("opens its chat in the one request that sends it", async () => {
    calls.quota = { ...QUOTA, sendShape: 2 }
    calls.run.mockImplementation(async (name: string) => (name === "askAI:enqueueTurn" ? { turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false } : null))
    render(<AskAIPageClient />)
    send("Which loops pay most?")
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(names()).toEqual(["askAI:enqueueTurn"])
    expect(sent()[0]).toMatchObject({ prompt: "Which loops pay most?", newThread: { network: expect.stringMatching(/sandbox|sepolia/) } })
    expect(sent()[0]).not.toHaveProperty("threadId")
  })

  it("a second one sent while it opens goes to the same chat", async () => {
    calls.quota = { ...QUOTA, sendShape: 2 }
    let open = (_: unknown) => undefined as void
    calls.run.mockImplementation((name: string) => (name === "askAI:enqueueTurn" ? new Promise((resolve) => (open = resolve)) : Promise.resolve(null)))
    render(<AskAIPageClient />)
    const [first, second] = within(screen.getByTestId("ask-ai-starters")).getAllByRole("button")
    // Two taps before the page has drawn the first.
    act(() => {
      first!.click()
      second!.click()
    })
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
    // It waits: its own request would have opened a second chat.
    expect(sent()).toHaveLength(1)
    await act(async () => open({ turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false }))
    await waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[1]).toMatchObject({ prompt: second!.textContent, threadId: "new" })
    expect(sent()[1]).not.toHaveProperty("newThread")
  })

  it("stops a question whose Stop came before the server had it", async () => {
    calls.quota = { ...QUOTA, sendShape: 2 }
    let open = (_: unknown) => undefined as void
    calls.run.mockImplementation((name: string) => (name === "askAI:enqueueTurn" ? new Promise((resolve) => (open = resolve)) : Promise.resolve(null)))
    const stops = () => calls.run.mock.calls.filter(([name]) => name === "askAI:cancelQueuedTurn").map(([, args]) => args)
    render(<AskAIPageClient />)
    send("Explain every market")
    await waitFor(() => expect(sent()).toHaveLength(1))
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Stop generating" })))
    expect(stops()).toEqual([])
    await act(async () => open({ turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false }))
    await waitFor(() => expect(stops()).toEqual([{ turnId: "t" }]))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop generating" })).toBeNull())
  })

  it("is asked once when the backend answers with a plain error", async () => {
    calls.quota = { ...QUOTA, sendShape: 2 }
    calls.run.mockRejectedValue(new Error("[Request ID: abc] Server Error"))
    render(<AskAIPageClient />)
    send("Hello")
    await waitFor(() => expect(sent()).toHaveLength(1))
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
    expect(sent()).toHaveLength(1)

    // Retry sends it again: there is no turn on the server to run again.
    calls.run.mockImplementation(async (name: string) => (name === "askAI:enqueueTurn" ? { turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false } : null))
    fireEvent.click(screen.getByRole("button", { name: /retry|try again/i }))
    await waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[1]).toMatchObject({ prompt: "Hello" })
    expect(calls.run.mock.calls.map(([name]) => name)).not.toContain("askAI:retryFailedTurn")
  })

  it("still opens the chat first on a backend from before that", async () => {
    calls.quota = QUOTA
    calls.run.mockImplementation(async (name: string) => (name === "askAI:create" ? { threadId: "made" } : { turnId: "t", promptMessageId: "m", duplicate: false }))
    render(<AskAIPageClient />)
    send("Hello")
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(names()).toEqual(["askAI:create", "askAI:enqueueTurn"])
    expect(sent()[0]).toMatchObject({ threadId: "made" })
    expect(sent()[0]).not.toHaveProperty("newThread")
  })
})

it("tells an older backend's refusal from a current one's fault", () => {
  const plain = new Error("[Request ID: abc] Server Error")
  const field = new Error("[Request ID: abc] Server Error ArgumentValidationError: extra field `timeZone`")
  expect([retriesWithOlderShape(plain, "older"), retriesWithOlderShape(plain, "unknown"), retriesWithOlderShape(plain, "current")]).toEqual([true, false, false])
  expect([retriesWithOlderShape(field, "unknown"), retriesWithOlderShape(field, "current")]).toEqual([true, false])
  const tooBig = Object.assign(new Error("Server Error"), { data: { message: "Sandbox snapshot is invalid: too many rows" } })
  expect(retriesWithOlderShape(tooBig, "current")).toBe(true)
})
