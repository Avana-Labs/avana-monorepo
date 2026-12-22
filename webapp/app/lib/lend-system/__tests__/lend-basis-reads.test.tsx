import { cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { LendHubAsset } from "../chain-lend-positions"

/**
 * Convex bill of the Lend principal: a wallet's history is read once per device, then again only after a new supply or
 * withdrawal shows in its activity. Each read is a Convex action (and a rate-limit write) per chain per page.
 */
const WALLET = "0x00000000000000000000000000000000000000a1"
const SPOKE = "0x00000000000000000000000000000000000000b1"
const HUB_ASSETS: LendHubAsset[] = [{ chainId: 1, slug: "usdc", underlying: `0x${"c".repeat(40)}`, decimals: 6, lendReserves: [{ spoke: SPOKE, reserveId: "1" }] }]
const supply = (key: string) => ({ key, kind: "AaveSpoke.Supply", address: SPOKE, blockNumber: "10", args: { user: WALLET, reserveId: "1", suppliedShares: "5000000", suppliedAmount: "5000000" } })

const state = vi.hoisted(() => ({ older: vi.fn(), activity: [] as { id: string; product: string }[] }))
vi.mock("convex/react", () => ({
  useAction: () => state.older,
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
vi.mock("@/app/lib/convex/use-fast-query", () => ({ useFastQuery: () => HUB_ASSETS }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => null }))
vi.mock("@/app/lib/activity/use-wallet-activity", () => ({ useWalletActivity: () => ({ rows: state.activity }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useLendSessionContext: () => ({ hydratePositions: vi.fn(), state: { markets: {} } }),
}))

import { useChainLendPositions } from "../use-chain-lend-positions"

beforeEach(() => {
  window.localStorage.clear()
  state.activity = [{ id: "a", product: "lend" }]
  state.older = vi.fn(async () => ({ status: "ok", proxies: [], next: null, records: [supply("a")] }))
})
afterEach(cleanup)

// COST BUDGET: page loads after the first make 0 history reads until the wallet supplies or withdraws again.
it("reads the history on the first visit, never on the next ones, and again after a new supply", async () => {
  const first = renderHook(() => useChainLendPositions(WALLET))
  await waitFor(() => expect(state.older).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(window.localStorage.length).toBeGreaterThan(0))
  first.unmount()

  for (let load = 0; load < 10; load++) renderHook(() => useChainLendPositions(WALLET)).unmount()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(state.older).toHaveBeenCalledTimes(1)

  state.activity = [{ id: "b", product: "lend" }, { id: "a", product: "lend" }]
  state.older = vi.fn(async () => ({ status: "ok", proxies: [], next: null, records: [supply("b"), supply("a")] }))
  renderHook(() => useChainLendPositions(WALLET))
  await waitFor(() => expect(state.older).toHaveBeenCalled())
})
