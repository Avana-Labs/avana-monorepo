import { act, cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const cache = vi.hoisted(() => ({ load: vi.fn(async () => []) }))

vi.mock("@/app/lib/routers/router-approvals-cache", () => ({ loadRouterApprovals: cache.load }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({
  useSiweAuth: () => ({ authedWallet: "0x000000000000000000000000000000000000dEaD", isSignedIn: true }),
}))
vi.mock("@/app/lib/settings/app-settings", () => ({ useAppSettings: () => ({ oneApprovalPerToken: false }) }))
vi.mock("@/app/lib/web3/active-chain", () => ({ useActiveChainKey: () => "ethereum" }))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))

import { RouterApprovalsWarmer } from "../deferred-panels"

beforeEach(() => {
  cache.load.mockClear()
  vi.useFakeTimers()
  // No idle callback: the timer stands in, as on Safari.
  vi.stubGlobal("requestIdleCallback", undefined)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the wallet panel's router approvals, read ahead", () => {
  it("are not read while the page only loads, so its chain read code stays off the load", async () => {
    render(<RouterApprovalsWarmer />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(cache.load).not.toHaveBeenCalled()
  })

  it("are read once the visitor moves and the page is idle", async () => {
    render(<RouterApprovalsWarmer />)
    await act(async () => {
      window.dispatchEvent(new Event("pointermove"))
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(cache.load).toHaveBeenCalledTimes(1)
    expect(cache.load).toHaveBeenCalledWith("0x000000000000000000000000000000000000dEaD", expect.any(Number))
  })
})
