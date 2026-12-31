import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

const engine = vi.hoisted(() => ({ membership: undefined as unknown, sandbox: true }))
vi.mock("@/app/lib/convex/tab-state", () => ({ useTabRead: () => engine.membership, tabPartOf: () => null }))
vi.mock("convex/react", () => ({ useQuery: () => undefined }))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/network-mode/client", async (original) => ({
  ...(await original<object>()),
  useSandboxPage: () => engine.sandbox,
}))

import { useConvexWalletOnboardingSummary } from "@/app/lib/swap-system/use-convex-wallet-balances"

const WALLET = "0x0000000000000000000000000000000000000a11"
const SINCE = Date.UTC(2026, 11, 1)

afterEach(() => {
  engine.membership = undefined
  engine.sandbox = true
  window.sessionStorage.clear()
})

describe("Member since on a Sandbox reload", () => {
  it("shows the tab's last answer while the engine starts", () => {
    engine.membership = { sinceMs: SINCE, discountBps: 0 }
    renderHook(() => useConvexWalletOnboardingSummary(WALLET)).unmount()
    engine.membership = undefined
    const { result } = renderHook(() => useConvexWalletOnboardingSummary(WALLET))
    expect(result.current).toEqual({ sinceMs: SINCE, discountBps: 0 })
  })

  it("waits in a new tab", () => {
    const { result } = renderHook(() => useConvexWalletOnboardingSummary(WALLET))
    expect(result.current).toBeUndefined()
  })

  it("keeps no copy outside the Sandbox", () => {
    engine.sandbox = false
    engine.membership = { sinceMs: SINCE, discountBps: 0 }
    renderHook(() => useConvexWalletOnboardingSummary(WALLET)).unmount()
    expect(window.sessionStorage.length).toBe(0)
  })
})
