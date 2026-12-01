import { act, renderHook, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { ChainLendRead, LendHubAsset } from "../chain-lend-positions"

const WALLET = "0x00000000000000000000000000000000000000a1"
const SPOKE = "0x00000000000000000000000000000000000000b1"
const asset = (slug: string, reserveId: string): LendHubAsset => ({
  chainId: 1,
  slug,
  underlying: `0x${reserveId.padStart(40, "c")}`,
  decimals: 6,
  lendReserves: [{ spoke: SPOKE, reserveId }],
})
const HUB_ASSETS = [asset("usdc", "1"), asset("usdt", "2"), asset("gho", "3")]

const hydratePositions = vi.hoisted(() => vi.fn())
const readContract = vi.hoisted(() =>
  vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    if (functionName !== "balanceOf" && args?.[0] === 2n) throw new Error("reserve read failed")
    return functionName === "balanceOf" ? 0n : 5_000_000n
  }),
)

vi.mock("convex/react", () => ({
  useQuery: () => HUB_ASSETS,
  useAction: () => vi.fn(),
  useConvexAuth: () => ({ isAuthenticated: false }),
}))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => ({ readContract }) }))
vi.mock("@/app/lib/chain/visible-interval", () => ({ everyWhileVisible: () => () => {} }))
vi.mock("@/app/lib/activity/use-wallet-activity", () => ({ useWalletActivity: () => ({ rows: [] }) }))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useLendSessionContext: () => ({
    hydratePositions,
    state: { markets: { usdc: { asset: { symbol: "USDC" } }, usdt: { asset: { symbol: "USDT" } } } },
  }),
}))

import { useChainLendPositions } from "../use-chain-lend-positions"
import { useLendSession } from "../use-lend-session"

describe("lend positions with a failed or missing market", () => {
  it("hydrates the readable markets and names a failed reserve read and a Hub asset missing from the snapshot", async () => {
    renderHook(() => useChainLendPositions(WALLET))
    await waitFor(() => expect(hydratePositions).toHaveBeenCalled())
    const [read, unread] = hydratePositions.mock.calls[0] as [ChainLendRead, string[]]
    expect(read.supplied).toEqual({ usdc: 5, gho: 5 })
    expect(unread).toEqual(["usdt", "gho"])
  })

  it("marks positions loaded after a partial read instead of waiting for every market", () => {
    const { result } = renderHook(() => useLendSession({ walletId: WALLET }))
    expect(result.current.positionsLoaded).toBe(false)
    act(() => result.current.hydratePositions({ supplied: {}, walletBalances: {} }, ["usdt"]))
    expect(result.current.positionsLoaded).toBe(true)
    expect(result.current.unreadMarkets).toEqual(["usdt"])
  })
})
