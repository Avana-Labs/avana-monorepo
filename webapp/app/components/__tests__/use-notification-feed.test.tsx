import { act, cleanup, renderHook } from "@testing-library/react"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const state = vi.hoisted(() => ({
  sandbox: false,
  wallet: null as string | null,
  rows: undefined as unknown[] | undefined,
  queryArgs: [] as unknown[],
  mutations: [] as Array<{ name: string; args: unknown }>,
}))

vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => state.sandbox }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({
  useSiweAuth: () => ({ authedWallet: state.wallet, isSignedIn: state.wallet !== null }),
}))
vi.mock("@/app/lib/convex/shared-client-query", () => ({
  useSharedQuery: (_ref: unknown, args: unknown) => {
    state.queryArgs.push(args)
    return args === "skip" ? undefined : state.rows
  },
  sharedMutation: async (ref: unknown, args: unknown) => {
    state.mutations.push({ name: getFunctionName(ref as never), args })
    return { updated: 1 }
  },
}))

const SANDBOX_WALLET = "0x0000000000000000000000000000000000000a11"
const CHAIN_WALLET = "0x00000000000000000000000000000000000000aa"

function row(id: string, read = false) {
  return { id, category: "earn", kind: "tx", title: id, body: "", createdAt: 0, read }
}

async function loadHook() {
  // Each test starts with no reads kept in this browser.
  vi.resetModules()
  return (await import("../site-chrome/use-notification-feed")).useNotificationFeed
}

beforeEach(() => {
  localStorage.clear()
  Object.assign(state, { sandbox: false, wallet: null, rows: [row("a"), row("b")], queryArgs: [], mutations: [] })
})

afterEach(() => {
  cleanup()
})

// Josue (2 Dec 2026): the Sandbox has a notification feed, and dismissing a For you card marks its notification read.
describe("useNotificationFeed in Sandbox", () => {
  it("reads the Sandbox wallet's feed without a sign-in", async () => {
    state.sandbox = true
    const useNotificationFeed = await loadHook()
    const { result } = renderHook(() => useNotificationFeed())
    expect(result.current.wallet).toBe(SANDBOX_WALLET)
    expect(state.queryArgs.at(-1)).toEqual({ wallet: SANDBOX_WALLET, limit: 100 })
  })

  it("marks a notification read at once and in the engine", async () => {
    state.sandbox = true
    const useNotificationFeed = await loadHook()
    const { result } = renderHook(() => useNotificationFeed())
    act(() => result.current.markRead(["a"]))
    expect(result.current.rows?.map((entry) => entry.read)).toEqual([true, false])
    expect(state.mutations).toEqual([{ name: "wallet/notifications:markRead", args: { wallet: SANDBOX_WALLET, ids: ["a"] } }])
    // Sandbox ids restart with each session, so they are not saved in this browser.
    expect(localStorage.length).toBe(0)
  })
})

describe("useNotificationFeed on a chain", () => {
  it("asks for a signed-in wallet first", async () => {
    const useNotificationFeed = await loadHook()
    const { result } = renderHook(() => useNotificationFeed())
    expect(result.current.wallet).toBeNull()
    expect(state.queryArgs.at(-1)).toBe("skip")
    act(() => result.current.markRead(["a"]))
    expect(state.mutations).toEqual([])
  })

  it("keeps a single read in this browser, as the backend has no single read yet", async () => {
    state.wallet = CHAIN_WALLET
    const useNotificationFeed = await loadHook()
    const first = renderHook(() => useNotificationFeed())
    act(() => first.result.current.markRead(["b"]))
    expect(first.result.current.rows?.map((entry) => entry.read)).toEqual([false, true])
    expect(state.mutations).toEqual([])
    first.unmount()

    // A later visit still shows it read.
    const reloaded = await loadHook()
    const second = renderHook(() => reloaded())
    expect(second.result.current.rows?.map((entry) => entry.read)).toEqual([false, true])
  })

  it("sends Mark all read and Clear All to the backend", async () => {
    state.wallet = CHAIN_WALLET
    const useNotificationFeed = await loadHook()
    const { result } = renderHook(() => useNotificationFeed())
    act(() => {
      result.current.markAllRead()
      result.current.clearAll()
    })
    expect(state.mutations).toEqual([
      { name: "wallet/notifications:markAllRead", args: { wallet: CHAIN_WALLET } },
      { name: "wallet/notifications:clearAll", args: { wallet: CHAIN_WALLET } },
    ])
  })
})
