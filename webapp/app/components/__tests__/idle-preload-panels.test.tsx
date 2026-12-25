import { cleanup } from "@testing-library/react"
import type { Address } from "viem"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const idle = vi.hoisted(() => ({ runs: [] as (() => void)[], menuLoaded: false }))

vi.mock("@/app/components/deferred-render", () => ({
  whenPageIdle: (run: () => void) => {
    idle.runs.push(run)
    return () => undefined
  },
}))
vi.mock("@/app/lib/i18n/use-translation", () => ({ useTranslation: () => ({ t: (s: string) => s }) }))
vi.mock("@/app/lib/siwe/use-siwe-auth", () => ({ useHydrated: () => true }))
vi.mock("../mobile-menu", () => {
  idle.menuLoaded = true
  return { MobileMenu: () => <div>menu</div> }
})
vi.mock("@/app/lib/web3/active-chain", () => ({ useActiveChainKey: () => "ethereum" }))
vi.mock("@/app/lib/chains", () => ({ chainIds: () => ({ ethereum: 11155111, base: 84532 }) }))

vi.mock("@/app/lib/convex/shared-client-query", () => ({
  sharedQueryOnce: async (query: unknown) =>
    query === "routers"
      ? [{ chainId: 11155111, borrow: "0x1111111111111111111111111111111111111111" }]
      : { markets: [{ chainId: 11155111, tokens: ["0x2222222222222222222222222222222222222222"] }], debtReserves: [] },
}))
vi.mock("@/convex/_generated/api", () => ({ api: { deployments: { routers: "routers" }, wallet: { positions: { borrowCatalog: "catalog" } } } }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => ({}) }))
vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({ viemRouterChain: () => ({ readContract: vi.fn() }) }))
const allowances = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("@/app/lib/routers/router-allowances", () => ({ readRouterAllowances: allowances.read, revokeRouterAllowance: vi.fn() }))
import { cachedRouterApprovals, invalidateRouterApprovals, loadRouterApprovals } from "@/app/lib/routers/router-approvals-cache"

const WALLET = "0x000000000000000000000000000000000000dEaD" as Address
const ROW = {
  chainId: 11155111,
  token: "0x2222222222222222222222222222222222222222" as Address,
  symbol: "USDC",
  router: "borrow" as const,
  spender: "0x1111111111111111111111111111111111111111" as Address,
  allowance: 5n,
}

afterEach(cleanup)

beforeEach(() => {
  invalidateRouterApprovals()
  allowances.read.mockReset()
})

describe("idle preloads", () => {

  it("reads router approvals once per wallet and network, and again after an invalidate", async () => {
    allowances.read.mockResolvedValue([ROW])
    await Promise.all([loadRouterApprovals(WALLET, 11155111), loadRouterApprovals(WALLET, 11155111)])
    expect(allowances.read).toHaveBeenCalledTimes(1)
    expect(cachedRouterApprovals(WALLET, 11155111)).toEqual([ROW])
    invalidateRouterApprovals(WALLET, 11155111)
    expect(cachedRouterApprovals(WALLET, 11155111)).toBeUndefined()
    await loadRouterApprovals(WALLET, 11155111)
    expect(allowances.read).toHaveBeenCalledTimes(2)
  })
})
