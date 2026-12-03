import { beforeEach, describe, expect, it, vi } from "vitest"

// anvil-qa F-052 (2 Dec 2026): the WETH/USD feed answered 0, so the WETH/USDC account's reads reverted (0xf9632e86).
// All accounts were read in one Promise.all, so the Portfolio Borrow tab never loaded and Net Value lost the whole
// borrow book, USDC/USDT collateral included.
const BAD = "0x00000000000000000000000000000000000000b2"
const state = vi.hoisted(() => ({ lensFails: new Set<string>() }))

vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({
    getBlockNumber: async () => 100n,
    readContract: async ({ args }: { args: [string, bigint[]] }) => {
      const ids = args[1].map(String)
      if (ids.some((id) => state.lensFails.has(id))) throw new Error("execution reverted: 0xf9632e86")
      return ids.map((id) => ({ marketId: BigInt(id), proxy: `proxy-${id}` }))
    },
  }),
}))
vi.mock("@/app/lib/borrow-system/current-account", () => ({
  readAccountData: async (_chain: unknown, account: { proxy: string }) => {
    if (account.proxy === BAD) throw new Error("execution reverted: 0xf9632e86")
    return { totalCollateralValue: 1n, totalDebtValueRay: 0n, healthFactor: 2n ** 256n - 1n }
  },
  readDebt: async () => 0n,
  readDrawnShares: async () => 0n,
  readPledgedPositions: async () => [],
}))

import { readChainAccountViews } from "@/app/lib/borrow-system/use-chain-borrow-positions"
import { borrowMarketFromSnapshot, emptyBorrowSystemState } from "@/app/lib/borrow-system/market-hydration"
import { selectPortfolioSupplyRows } from "@/app/lib/borrow-system/dashboard-selectors"

const WALLET = "0x00000000000000000000000000000000000000aa"
const account = (marketId: string, proxy: string, poolSlug: string) => ({
  chainId: 31337,
  integrationId: 1,
  marketId,
  spoke: "0x00000000000000000000000000000000000000cc",
  proxy,
  poolSlug,
})
const usdcUsdt = account("1", "0x00000000000000000000000000000000000000b1", "v3-usdc-usdt")
const wethUsdc = account("2", BAD, "v3-weth-usdc")
const adapterRefs = {
  adapters: [{ chainId: 31337, integrationId: 1, aaveAdapter: "0xad", lpVault: "0xvault", riskModule: "0xrisk" }],
  lenses: [],
  accounts: [usdcUsdt, wethUsdc],
  debtReserves: [],
}

beforeEach(() => state.lensFails.clear())

describe("reading the wallet's borrow accounts (F-052)", () => {
  it("loads every account it can and reports the one whose read reverts", async () => {
    const { views, unavailable } = await readChainAccountViews(WALLET, adapterRefs as never)
    expect(views.map(({ view }) => view.proxy)).toEqual([usdcUsdt.proxy])
    expect(unavailable).toEqual([wethUsdc])
  })

  it("fails as a whole only when no account can be read (the caller keeps its last positions)", async () => {
    await expect(readChainAccountViews(WALLET, { ...adapterRefs, accounts: [wethUsdc] } as never)).rejects.toThrow(
      /0xf9632e86/,
    )
  })

  it("reads each market alone when the Lens batch reverts on one of them", async () => {
    state.lensFails.add("2")
    const lensRefs = { lenses: [{ chainId: 31337, lens: "0x1e" }], accounts: [usdcUsdt, wethUsdc], debtReserves: [] }
    const { views, unavailable } = await readChainAccountViews(WALLET, lensRefs as never)
    expect(views.map(({ view }) => String(view.marketId))).toEqual(["1"])
    expect(unavailable).toEqual([wethUsdc])
  })
})

describe("the Portfolio row of an account that could not be read (F-052)", () => {
  it("keeps the account as a 'Price unavailable' row instead of dropping it or showing $0", () => {
    const market = borrowMarketFromSnapshot(
      {
        slug: "v3-weth-usdc",
        scope: "pool",
        spokeId: "0xcc",
        lpPriceUsd: 0,
        suppliedUsd: 0,
        borrowedUsd: 0,
        availableUsd: 0,
        utilizationPct: 0,
        supplyApyPct: 0,
        borrowAprPct: 0,
        tvlUsd: 0,
        volumeUsd: 0,
        feesUsd: 0,
      },
      [],
    )
    const empty = emptyBorrowSystemState("w")
    const state = {
      ...empty,
      markets: { [market.id]: market },
      accounts: { w: { ...empty.accounts.w!, unavailableMarketIds: [market.id, "unknown-market"] } },
    }
    const rows = selectPortfolioSupplyRows(state, "w")
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      priceUnavailable: true,
      healthFactor: null,
      pool: { id: market.id, collateralUsd: 0 },
    })
  })
})
