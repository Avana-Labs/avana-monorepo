import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { getFunctionName, type FunctionReference } from "convex/server"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

/**
 * The page's RPC budget. Once, one Borrow sent 148 requests with 982 contract reads, 101 of them different:
 * Borrow, Loop, Lend and the wallet's balances each read the chain on their own timers and on every step of the action.
 * All of them run here on one wallet with a counting node. The rule: nothing is asked twice at one block, an action costs
 * one round of reads, an idle minute at most one, a hidden tab none.
 */
const MAX_REQUESTS_ON_LOAD = 8
const MAX_REQUESTS_AFTER_ACTION = 6
const MAX_REPEATS_PER_BLOCK = 1

const WALLET = "0x00000000000000000000000000000000000000aa"
const PROXY = "0x00000000000000000000000000000000000000f3"
const SPOKE = "0x00000000000000000000000000000000000000f2"
const VAULT = "0x00000000000000000000000000000000000000f1"
const RISK = "0x00000000000000000000000000000000000000f6"
const USDC = "0x00000000000000000000000000000000000000c1"
const WETH = "0x00000000000000000000000000000000000000c2"
const MANAGER = "0x00000000000000000000000000000000000000f5"
const POOL = `0x${"11".repeat(32)}`
const KEY = `0x${"0".repeat(62)}2a`
const ZERO = "0x0000000000000000000000000000000000000000"

const node = vi.hoisted(() => ({
  head: 100n,
  reads: [] as string[],
  /** Reads leave together per 16 ms window (Multicall3): one request per window with a read in it. */
  windows: new Set<number>(),
  answers: {} as Record<string, (args: readonly unknown[]) => unknown>,
}))
const count = vi.hoisted(() => (key: string) => {
  node.reads.push(key)
  node.windows.add(Math.floor(performance.now() / 16))
})
// The tab's personal reads (tab-state.ts) through the mocked reads below.
vi.mock("@/app/lib/convex/tab-state", async () => ({ useTabRead: (await import("convex/react")).useQuery, tabPartOf: () => null }))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({
    getBlockNumber: async () => {
      count("eth_blockNumber")
      return node.head
    },
    getBalance: async () => {
      count("eth_getBalance")
      return 10n ** 18n
    },
    getLogs: async ({ address }: { address: string }) => {
      count(`eth_getLogs:${address}`)
      return [{ args: { tokenId: 7n } }]
    },
    readContract: async ({ address, functionName, args = [], blockNumber }: { address: string; functionName: string; args?: readonly unknown[]; blockNumber?: bigint }) => {
      count(`${blockNumber}:${address.toLowerCase()}:${functionName}:${args.map(String).join(",").toLowerCase()}`)
      const answer = node.answers[functionName]
      if (!answer) throw new Error(`unexpected read ${functionName}`)
      return answer(args)
    },
  }),
}))

const convex = vi.hoisted(() => ({ rows: {} as Record<string, unknown> }))
vi.mock("convex/react", () => ({
  useQuery: (query: FunctionReference<"query">, args: unknown) => (args === "skip" ? undefined : convex.rows[getFunctionName(query)]),
  useAction: () => async () => ({ status: "ok", records: [], next: null }),
  useConvexAuth: () => ({ isAuthenticated: false }),
}))
vi.mock("@/app/lib/convex/has-convex-client", () => ({ hasConvexClient: true }))
vi.mock("@/app/lib/activity/use-wallet-activity", () => ({ useWalletActivity: () => ({ rows: [] }) }))
const session = vi.hoisted(() => ({
  borrow: { hydrateAccountPositions: vi.fn(), state: { markets: { pool: { id: "pool", snapshot: { lpTokenPriceUsd6: 1_000_000n } } } } },
  lend: { hydratePositions: vi.fn(), state: { markets: { usdc: { asset: { symbol: "USDC" } } } } },
}))
vi.mock("@/app/lib/avana-session/avana-sessions-context", () => ({
  useBorrowSessionContext: () => session.borrow,
  useLendSessionContext: () => session.lend,
}))

import { requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { useChainBorrowPositions } from "@/app/lib/borrow-system/use-chain-borrow-positions"
import { resetSharedReads } from "@/app/lib/chain/shared-reads"
import { chainIds } from "@/app/lib/chains"
import { requestLendPositionsRefresh, useChainLendPositions } from "@/app/lib/lend-system/use-chain-lend-positions"
import type { LoopMarket } from "@/app/lib/loop-system/types"
import { useLoopSession } from "@/app/lib/loop-system/use-loop-session"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"
import { refreshWalletBalances, useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"

const chainId = chainIds().ethereum
const marketRow = (marketId: string, poolSlug: string) => ({ chainId, integrationId: 4, marketId, spoke: SPOKE, poolSlug, tokens: [USDC, WETH], tokenDecimals: [6, 18] })
const walletMarket = (marketId: string) => ({
  marketId, slug: `m${marketId}`, name: "USDC / WETH", symbol: "LP", tokens: [USDC, WETH], tickLower: -100, tickUpper: 100, ammProtocol: "0x", integrationId: 4,
  vaultToken: VAULT, vaultDecimals: 6, acceptedPrice: "100000000", collateralFactorBps: 8_000, lpVault: VAULT, riskModule: RISK, integrationKind: "uniswap-v4", pool: POOL,
})
const loopMarket = {
  id: "pool--usdc", chainId, marketId: "103", integrationId: 4, poolSlug: "pool", poolId: POOL,
  debt: { symbol: "USDC", decimals: 6, reserveId: "2", borrowApy: 0.05 },
  bands: [{ marketId: "103", integrationId: 4, tickLower: -100, tickUpper: 100, collateralFactor: 0.9, maxLeverage: 7, swapFeeApr: 0.08 }],
  collateralFactor: 0.9,
} as unknown as LoopMarket

beforeEach(() => {
  localStorage.clear()
  resetSharedReads()
  resetChainProgress()
  Object.assign(node, { head: 100n, reads: [], windows: new Set() })
  node.answers = {
    accountOf: ([, marketId]) => (marketId === 103n ? PROXY : ZERO),
    getUserAccountData: () => ({ totalCollateralValue: 10n ** 28n, totalDebtValueRay: 10n ** 54n, healthFactor: 2n * 10n ** 18n, avgCollateralFactor: 0n }),
    getUserTotalDebt: () => 1_000_000n,
    getUserPosition: () => ({ drawnShares: 1n }),
    positionsOf: () => [KEY],
    getPosition: () => ({ account: PROXY, marketId: 103n, liquidity: 1_000n, credit: 1n }),
    positionInfo: () => [POOL, -100, 100, 1_000n],
    feesOf: () => [0n, 0n],
    getUserSuppliedAssets: () => 5_000_000n,
    getUserSuppliedShares: () => 5_000_000n,
    balanceOf: () => 1n,
    decimals: () => 6,
    symbol: () => "USDC",
    POSITION_MANAGER: () => MANAGER,
    POOL_MANAGER: () => MANAGER,
    extsload: () => `0x${"0".repeat(64)}`,
    ownerOf: () => WALLET,
    routeOf: () => 104n,
    previewCredit: () => 1_000_000n,
  }
  convex.rows = {
    "wallet/positions:borrowCatalog": {
      adapters: [{ chainId, integrationId: 4, aaveAdapter: RISK, lpVault: VAULT, riskModule: RISK }],
      markets: [marketRow("103", "pool"), marketRow("104", "m104"), marketRow("105", "m105")],
      debtReserves: [{ chainId, spoke: SPOKE, reserveId: "2", asset: USDC, assetSlug: "usdc", decimals: 6, priceUsd8: "100000000" }],
      tokenPrices: [{ chainId, token: USDC, priceUsd8: "100000000" }],
    },
    "wallet/positions:borrowAccountPointers": [],
    "hubAssets:list": [{ chainId, slug: "usdc", underlying: USDC, decimals: 6, lendReserves: [{ spoke: SPOKE, reserveId: "1" }] }],
    "deployments:swapContractsOf": { tokens: [{ symbol: "USDC", address: USDC }] },
    "collateralMarkets:listForWallet": [walletMarket("103"), walletMarket("104")],
  }
})
afterEach(cleanup)

const quiet = (ms = 150) => act(() => new Promise<void>((done) => setTimeout(done, ms)))
function take() {
  const repeats = new Map<string, number>()
  for (const read of node.reads) repeats.set(read, (repeats.get(read) ?? 0) + 1)
  const worst = [...repeats].sort((a, b) => b[1] - a[1])[0]
  const result = { reads: node.reads.length, requests: node.windows.size, worst: worst?.[1] ?? 0, worstRead: worst?.[0] }
  node.reads = []
  node.windows = new Set()
  return result
}

/** Everything the app mounts for a signed-in wallet, twice over for the balances (the header and the page). */
function usePage() {
  useChainBorrowPositions(WALLET)
  useChainLendPositions(WALLET)
  useConvexProductWalletBalances(WALLET)
  const balances = useConvexProductWalletBalances(WALLET)
  const loop = useLoopSession({ walletId: WALLET })
  return { balances, loop }
}

it("reads each figure once per block on load, after an action and while the page sits idle", async () => {
  const { result, rerender } = renderHook(usePage)
  act(() => result.current.loop.hydrateMarkets([loopMarket]))
  await waitFor(() => expect(result.current.loop.positions).toHaveLength(1))
  await waitFor(() => expect(result.current.balances?.length).toBeGreaterThan(0))
  await quiet()
  const load = take()
  expect(load.worst, load.worstRead).toBeLessThanOrEqual(MAX_REPEATS_PER_BLOCK)
  expect(load.requests).toBeLessThanOrEqual(MAX_REQUESTS_ON_LOAD)

  // New prices from Convex draw the same reading again.
  convex.rows = { ...convex.rows, "wallet/positions:borrowCatalog": { ...(convex.rows["wallet/positions:borrowCatalog"] as object) } }
  rerender()
  await quiet()
  expect(take().reads).toBe(0)

  // One Borrow: asked, sent, mined, then every session is told to refresh.
  act(() => reportChainProgress({ sentAt: Date.now() }))
  act(() => reportChainProgress({ hash: "0x01", chainId }))
  await quiet()
  expect(take().reads).toBe(0)
  node.head = 103n
  act(() => {
    reportChainProgress({ hash: "0x01", chainId, block: 103n })
    requestBorrowPositionsRefresh()
    requestLendPositionsRefresh()
    refreshWalletBalances()
  })
  await quiet()
  const action = take()
  expect(action.reads).toBeGreaterThan(0)
  expect(action.worst, action.worstRead).toBeLessThanOrEqual(MAX_REPEATS_PER_BLOCK)
  expect(action.requests).toBeLessThanOrEqual(MAX_REQUESTS_AFTER_ACTION)
  // The known NFTs still add up to the wallet's count: no event scan.
  expect(action.worstRead).not.toContain("eth_getLogs")
})
