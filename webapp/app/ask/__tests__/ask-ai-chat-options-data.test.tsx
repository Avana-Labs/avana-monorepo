import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  error: null as Error | null,
  mutations: new Map<string, ReturnType<typeof vi.fn>>(),
}))
vi.mock("@/convex/_generated/api", () => {
  const names = (prefix: string) => new Proxy({}, { get: (_, name) => `${prefix}.${String(name)}` })
  return { api: { askAI: names("askAI"), askAIChats: names("askAIChats") } }
})
vi.mock("convex/react", () => ({
  useQuery: (name: string) => {
    if (state.error) throw state.error
    return state.queries[name]
  },
  useMutation: (name: string) => {
    if (!state.mutations.has(name)) state.mutations.set(name, vi.fn(async () => ({})))
    return state.mutations.get(name)
  },
}))

import { useAskAIChatOptions } from "../ask-ai-chat-options-data"

let latest: ReturnType<typeof useAskAIChatOptions>
function Probe() {
  latest = useAskAIChatOptions("sandbox")
  return <>{latest.source}</>
}
const OPTIONS = { pinned: [{ threadId: "t-1", title: "A", updatedAt: 1, status: "active", createdAt: 1 }], shares: [] }

beforeEach(() => {
  state.queries = { "askAIChats.options": OPTIONS }
  state.error = null
  state.mutations.clear()
})
afterEach(() => {
  cleanup()
})

describe("useAskAIChatOptions", () => {
  it("a backend without them, or another shape, leaves the options undefined and nothing crashes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    state.error = new Error("Could not find public function for 'askAIChats:options'")
    expect(() => render(<Probe />)).not.toThrow()
    expect(latest.options).toBeUndefined()
    cleanup()
    state.error = null
    state.queries = { "askAIChats.options": { used: 1 } }
    render(<Probe />)
    expect(latest.options).toBeUndefined()
  })

  it("a chat whose answer is still being written is stopped, then deleted", async () => {
    render(<Probe />)
    const forget = state.mutations.get("askAI.forget")!
    forget.mockResolvedValueOnce({ forgotten: false }).mockResolvedValueOnce({ forgotten: true })
    await act(async () => latest.deleteThread("t-1"))
    expect(state.mutations.get("askAI.cancelRunningTurn")).toHaveBeenCalledWith({ threadId: "t-1" })
    expect(forget).toHaveBeenCalledTimes(2)
  })
})
