import { act, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { getFunctionName } from "convex/server"

const WALLET = "0x00000000000000000000000000000000000000aa"
const asked: string[] = []
const watched: string[] = []
let feed: unknown = []
vi.mock("@/app/lib/convex/shared-client-query", () => ({
  sharedQueryOnce: async (ref: unknown) => (asked.push(getFunctionName(ref as never)), { needs: [], watch: [] }),
  useSharedQuery: (ref: unknown, args: unknown) => (args !== "skip" && watched.push(getFunctionName(ref as never)), undefined),
  sharedMutation: async () => undefined,
}))
vi.mock("@/app/lib/convex/tab-state", () => ({ useTabRead: (ref: unknown, args: unknown) => (args === "skip" ? undefined : getFunctionName(ref as never) === "wallet/notifications:list" ? feed : undefined) }))
vi.mock("@/app/lib/network-mode/client", () => ({ useIsSandbox: () => false, useNetworkMode: () => "sepolia" }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useSiweAuth: () => ({ authedWallet: WALLET, isSignedIn: true }) }))
vi.mock("@/app/lib/prices/token-prices-context", () => ({ usePriceFor: () => () => null }))
vi.mock("../site-chrome/use-notification-feed", () => ({ useSandboxAlertArgs: () => ({}) }))

const { useNotificationDigest, DIGEST_REFRESH_MS } = await import("../site-chrome/use-notification-digest")

function Bell() {
  useNotificationDigest()
  return null
}

afterEach(() => vi.useRealTimers())

describe("the bell's digest", () => {
  // COST BUDGET: an hour open is 13 digest calls (one, then one per 5 minutes), whatever the sampler writes; no subscription.
  it("is asked, never watched: 13 calls an hour, and one more when the wallet's feed changes", async () => {
    vi.useFakeTimers()
    asked.length = 0
    watched.length = 0
    const view = render(<Bell />)
    await act(async () => {})
    for (let i = 0; i < 12; i++) await act(async () => void vi.advanceTimersByTime(DIGEST_REFRESH_MS))
    expect(asked.filter((n) => n === "wallet/notifications:digest")).toHaveLength(13)
    expect(watched).not.toContain("wallet/notifications:digest")
    feed = [{ id: "new" }]
    view.rerender(<Bell />)
    await act(async () => {})
    expect(asked.filter((n) => n === "wallet/notifications:digest")).toHaveLength(14)
  })

  // The drawer opens on its numbers (Josue, 22 Dec): it reads the answer the bell already has, in its first render.
  it("gives a caller mounting later the tab's answer at once, and callers mounting together one request", async () => {
    asked.length = 0
    const seen: unknown[] = []
    function Drawer() {
      seen.push(useNotificationDigest().digest)
      return null
    }
    render(
      <>
        <Bell />
        <Bell />
      </>,
    )
    await act(async () => {})
    expect(asked.filter((n) => n === "wallet/notifications:digest")).toHaveLength(1)
    render(<Drawer />)
    expect(seen[0]).toEqual({ needs: [], watch: [] })
  })
})
