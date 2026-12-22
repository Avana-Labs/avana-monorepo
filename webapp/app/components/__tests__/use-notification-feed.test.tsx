import { act, cleanup, renderHook } from "@testing-library/react"
import type { OptimisticLocalStore } from "convex/browser"
import { getFunctionName } from "convex/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DEFAULT_APP_SETTINGS } from "@/app/lib/settings/app-settings"

const state = vi.hoisted(() => ({
  sandbox: false,
  wallet: null as string | null,
  rows: undefined as unknown[] | undefined,
  queryArgs: [] as unknown[],
  mutations: [] as Array<{ name: string; args: unknown; optimistic?: boolean }>,
}))

// The tab's personal reads (tab-state.ts) through the mocked reads below.
vi.mock("@/app/lib/convex/tab-state", async () => ({ useTabRead: (await import("@/app/lib/convex/shared-client-query")).useSharedQuery, tabPartOf: () => null }))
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
vi.mock("@/app/lib/convex/siwe-convex-provider", () => ({
  getSiweConvexClient: () => ({
    mutation: async (ref: unknown, args: unknown, options?: { optimisticUpdate?: unknown }) => {
      state.mutations.push({ name: getFunctionName(ref as never), args, optimistic: typeof options?.optimisticUpdate === "function" })
      return { updated: 1 }
    },
  }),
}))

const SANDBOX_WALLET = "0x0000000000000000000000000000000000000a11"
const CHAIN_WALLET = "0x00000000000000000000000000000000000000aa"

function row(id: string, read = false) {
  return { id, category: "earn", kind: "tx", title: id, body: "", createdAt: 0, read }
}

async function loadModule() {
  // Each test starts with no reads made in this tab.
  vi.resetModules()
  return import("../site-chrome/use-notification-feed")
}

beforeEach(() => {
  Object.assign(state, { sandbox: false, wallet: null, rows: [row("a"), row("b")], queryArgs: [], mutations: [] })
})

afterEach(() => {
  cleanup()
})

// Josue (2 Dec 2026): the Sandbox has a notification feed, and dismissing a For you card marks its notification read.
describe("useNotificationFeed in Sandbox", () => {
  it("reads the Sandbox wallet's feed without a sign-in", async () => {
    state.sandbox = true
    const { useNotificationFeed } = await loadModule()
    const { result } = renderHook(() => useNotificationFeed())
    expect(result.current.wallet).toBe(SANDBOX_WALLET)
    // The engine builds the feed on each read, so it is given Settings → Alerts to apply.
    expect(state.queryArgs.at(-1)).toEqual({ wallet: SANDBOX_WALLET, limit: 100, alerts: DEFAULT_APP_SETTINGS.alerts })
  })

  it("marks a notification read at once and in the engine", async () => {
    state.sandbox = true
    const { useNotificationFeed } = await loadModule()
    const { result } = renderHook(() => useNotificationFeed())
    act(() => result.current.markRead(["a"]))
    expect(result.current.rows?.map((entry) => entry.read)).toEqual([true, false])
    expect(state.mutations).toEqual([
      { name: "wallet/notifications:markRead", args: { wallet: SANDBOX_WALLET, ids: ["a"] }, optimistic: true },
    ])
  })
})

// P11: on a chain a single read reaches the backend, so it holds in every browser.
describe("useNotificationFeed on a chain", () => {
  it("asks for a signed-in wallet first", async () => {
    const { useNotificationFeed } = await loadModule()
    const { result } = renderHook(() => useNotificationFeed())
    expect(result.current.wallet).toBeNull()
    expect(state.queryArgs.at(-1)).toBe("skip")
    act(() => result.current.markRead(["a"]))
    expect(state.mutations).toEqual([])
  })

  it("marks a notification read at once and sends it to the backend with an optimistic update", async () => {
    state.wallet = CHAIN_WALLET
    const { useNotificationFeed } = await loadModule()
    const { result } = renderHook(() => useNotificationFeed())
    act(() => result.current.markRead(["b"]))
    expect(result.current.rows?.map((entry) => entry.read)).toEqual([false, true])
    expect(state.mutations).toEqual([
      { name: "wallet/notifications:markRead", args: { wallet: CHAIN_WALLET, ids: ["b"] }, optimistic: true },
    ])
  })

  it("sends Mark all read and Clear All to the backend", async () => {
    state.wallet = CHAIN_WALLET
    const { useNotificationFeed } = await loadModule()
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

  it("shows the rows read and drops the bell's count until the backend answers", async () => {
    const { markReadOptimistically } = await loadModule()
    const lists = [
      { args: { wallet: CHAIN_WALLET, limit: 100 }, value: [row("a"), row("b"), row("c", true)] },
      { args: { wallet: SANDBOX_WALLET, limit: 100 }, value: [row("a")] },
    ]
    const writes: Array<{ name: string; args: unknown; value: unknown }> = []
    const store = {
      getAllQueries: (ref: unknown) => (getFunctionName(ref as never) === "wallet/notifications:list" ? lists : []),
      getQuery: (ref: unknown, args: { wallet: string }) =>
        getFunctionName(ref as never) === "wallet/notifications:unreadCount" && args.wallet === CHAIN_WALLET ? 2 : undefined,
      setQuery: (ref: unknown, args: unknown, value: unknown) => writes.push({ name: getFunctionName(ref as never), args, value }),
    } as unknown as OptimisticLocalStore

    markReadOptimistically(store, { wallet: CHAIN_WALLET, ids: ["a", "c", "x"] })
    expect(writes).toEqual([
      {
        name: "wallet/notifications:list",
        args: { wallet: CHAIN_WALLET, limit: 100 },
        value: [row("a", true), row("b"), row("c", true)],
      },
      { name: "wallet/notifications:unreadCount", args: { wallet: CHAIN_WALLET }, value: 1 },
    ])
  })
})
