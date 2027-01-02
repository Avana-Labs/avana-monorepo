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

import { AskAIPageClient } from "../ask-ai-page-client"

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
    // A backend from before the one chat list is not sent the network of an open chat.
    expect(sent()[1]).not.toHaveProperty("network")
  })

  it("a message in an open chat names the network it is asked from, for a backend that takes it", async () => {
    calls.quota = { ...QUOTA, sendShape: 4 }
    let open = (_: unknown) => undefined as void
    calls.run.mockImplementation((name: string) => (name === "askAI:enqueueTurn" ? new Promise((resolve) => (open = resolve)) : Promise.resolve(null)))
    render(<AskAIPageClient />)
    const [first, second] = within(screen.getByTestId("ask-ai-starters")).getAllByRole("button")
    act(() => {
      first!.click()
      second!.click()
    })
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
    await act(async () => open({ turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false }))
    await waitFor(() => expect(sent()).toHaveLength(2))
    expect(sent()[1]).toMatchObject({ threadId: "new", network: expect.stringMatching(/^(sandbox|sepolia)$/) })
  })

  it("sends the tab's language, currency and name state to a backend that takes them", async () => {
    calls.quota = { ...QUOTA, sendShape: 7 }
    calls.run.mockImplementation(async (name: string) => (name === "askAI:enqueueTurn" ? { turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false } : null))
    render(<AskAIPageClient />)
    send("ステーブルコインの金利は？")
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(sent()[0]).toMatchObject({ asker: { region: navigator.language, named: false } })
  })

  it("an older backend is never sent them", async () => {
    calls.quota = { ...QUOTA, sendShape: 6 }
    calls.run.mockImplementation(async (name: string) => (name === "askAI:enqueueTurn" ? { turnId: "t", promptMessageId: "m", threadId: "new", duplicate: false } : null))
    render(<AskAIPageClient />)
    send("ステーブルコインの金利は？")
    await waitFor(() => expect(sent()).toHaveLength(1))
    expect(sent()[0]).not.toHaveProperty("asker")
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
})
