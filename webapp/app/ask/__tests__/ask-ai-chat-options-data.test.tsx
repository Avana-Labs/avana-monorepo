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

  it("a chat whose answer is still being written is stopped, then deleted", async () => {
    render(<Probe />)
    const forget = state.mutations.get("askAI.forget")!
    forget.mockResolvedValueOnce({ forgotten: false }).mockResolvedValueOnce({ forgotten: true })
    await act(async () => latest.deleteThread("t-1"))
    expect(state.mutations.get("askAI.cancelRunningTurn")).toHaveBeenCalledWith({ threadId: "t-1" })
    expect(forget).toHaveBeenCalledTimes(2)
  })

  it("a chat in a project shows as pinned the moment Pin is pressed, and stays if the server lags", async () => {
    render(<Probe />)
    let finish!: () => void
    state.mutations.get("askAIChats.setPinned")!.mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
    let pinning!: Promise<void>
    act(() => void (pinning = latest.setPinned("t-2", true, { threadId: "t-2", title: "B", updatedAt: 2, projectId: "p-1" })))
    expect(latest.options?.pinned.map((thread) => [thread.threadId, thread.projectId])).toEqual([
      ["t-2", "p-1"],
      ["t-1", undefined],
    ])
    await act(async () => {
      finish()
      await pinning
    })
    // Resolved: the server's own list again.
    expect(latest.options?.pinned.map((thread) => thread.threadId)).toEqual(["t-1"])
  })

  it("Unpin takes the chat off at once and puts it back if the server refuses", async () => {
    render(<Probe />)
    state.mutations.get("askAIChats.setPinned")!.mockRejectedValueOnce(new Error("refused"))
    let unpinning!: Promise<void>
    act(() => void (unpinning = latest.setPinned("t-1", false)))
    expect(latest.options?.pinned).toEqual([])
    await act(async () => expect(unpinning).rejects.toThrow("refused"))
    expect(latest.options?.pinned.map((thread) => thread.threadId)).toEqual(["t-1"])
  })

  it("a pinned chat moved into a project never leaves Pinned while the move is on its way", async () => {
    const { rerender } = render(<Probe />)
    let finish!: () => void
    const move = new Promise<void>((resolve) => (finish = resolve))
    let moving!: Promise<void>
    act(() => void (moving = latest.keepPinnedWhile("t-1", "p-9", move)))
    // The server dropping it for a moment changes nothing on screen.
    state.queries = { "askAIChats.options": { pinned: [], shares: [] } }
    rerender(<Probe />)
    expect(latest.options?.pinned.map((thread) => [thread.threadId, thread.projectId])).toEqual([["t-1", "p-9"]])
    await act(async () => {
      finish()
      await moving
    })
  })
})
