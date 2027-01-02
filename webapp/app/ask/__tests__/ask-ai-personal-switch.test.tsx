import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const calls = vi.hoisted(() => ({
  quota: undefined as Record<string, unknown> | undefined,
  run: vi.fn(),
  messages: [] as Array<Record<string, unknown>>,
  parts: [] as Array<Record<string, unknown>>,
}))
const NONE: never[] = []
const THREAD = { threadId: "chat", title: "Rates", status: "active", createdAt: 1, updatedAt: 1 }

vi.mock("../components/ask-ai-side-panel", () => ({ AskAISidePanel: () => null, AskAIPositionChip: () => null, AskAISettingsMenu: () => null, ASK_AI_COMPOSE_EVENT: "ask-ai:compose", ASK_AI_OPEN_SETTINGS_EVENT: "ask-ai:open-settings" }))
vi.mock("convex/react", () => {
  const mutations = new Map<string, (args: unknown) => unknown>()
  return {
    useQuery: (query: never, args: unknown) => {
      if (args === "skip") return undefined
      const name = getFunctionName(query)
      if (name === "askAI:quota") return calls.quota
      if (name === "askAI:messageParts") return calls.parts
      return NONE
    },
    usePaginatedQuery: (query: never, args: { status?: string }) => ({
      results: getFunctionName(query) === "askAI:listPage" && args.status === "active" ? [THREAD] : NONE,
      status: "Exhausted",
      loadMore: vi.fn(),
    }),
    useMutation: (mutation: never) => {
      const name = getFunctionName(mutation)
      if (!mutations.has(name)) mutations.set(name, (args) => calls.run(name, args))
      return mutations.get(name)
    },
  }
})
vi.mock("@convex-dev/agent/react", () => ({ useUIMessages: (_query: unknown, args: unknown) => ({ results: args === "skip" ? NONE : calls.messages, status: "Exhausted", loadMore: vi.fn() }) }))

import { AskAIPageClient } from "../ask-ai-page-client"
import { DisplayPreferencesProvider } from "@/app/components/display-preferences"

const QUOTA = { used: 0, limit: 50, resetsAt: Date.now() + 3_600_000, pausedUntil: null, sendShape: 7 }
const send = (text: string) => {
  fireEvent.change(screen.getByLabelText("Ask Avana a question"), { target: { value: text } })
  fireEvent.keyDown(screen.getByLabelText("Ask Avana a question"), { key: "Enter" })
}
const message = (id: string, role: "user" | "assistant", text: string, order: number) => ({
  id,
  key: id,
  role,
  text,
  parts: [{ type: "text", text }],
  status: "success",
  order,
  stepOrder: 0,
  _creationTime: Date.now() + order,
})

beforeAll(() => {
  Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: vi.fn() })
})
beforeEach(() => {
  calls.run.mockReset()
  calls.quota = QUOTA
  calls.messages = []
  calls.parts = []
  window.sessionStorage.clear()
  window.localStorage.clear()
  window.history.replaceState(null, "", "/ask?chat=chat")
})
afterEach(cleanup)

describe("a yes to Ask AI's offer to switch", () => {
  it("switches the app's language and currency as the globe panel does, for a question sent here", async () => {
    calls.run.mockImplementation(async (name: string) => (name === "askAI:enqueueTurn" ? { turnId: "t", promptMessageId: "u2", threadId: "chat", duplicate: false } : null))
    const view = render(
      <DisplayPreferencesProvider>
        <AskAIPageClient />
      </DisplayPreferencesProvider>,
    )
    await waitFor(() => expect(screen.getByLabelText("Ask Avana a question")).toBeTruthy())
    send("はい")
    await waitFor(() => expect(calls.run.mock.calls.some(([name]) => name === "askAI:enqueueTurn")).toBe(true))
    calls.messages = [message("u1", "user", "ステーブルコインの金利は？", 0), message("a1", "assistant", "4.2% です。", 0), message("u2", "user", "はい", 1), message("a2", "assistant", "日本語に切り替えました。", 1)]
    calls.parts = [{ messageId: "a2", parts: { personal: { languageSwitch: { language: "JA", currency: "JPY", at: Date.now() } } } }]
    await act(async () =>
      view.rerender(
        <DisplayPreferencesProvider>
          <AskAIPageClient />
        </DisplayPreferencesProvider>,
      ),
    )
    await waitFor(() => expect(window.localStorage.getItem("avana-language")).toBe("JA"))
    expect(window.localStorage.getItem("avana-currency")).toBe("JPY")
    expect(document.documentElement.lang).toBe("ja")
  })

  it("never switches for an answer to a question sent elsewhere", async () => {
    calls.messages = [message("u2", "user", "はい", 1), message("a2", "assistant", "日本語に切り替えました。", 1)]
    calls.parts = [{ messageId: "a2", parts: { personal: { languageSwitch: { language: "JA", currency: "JPY", at: Date.now() } } } }]
    render(
      <DisplayPreferencesProvider>
        <AskAIPageClient />
      </DisplayPreferencesProvider>,
    )
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 50))))
    expect(window.localStorage.getItem("avana-language")).not.toBe("JA")
  })
})
