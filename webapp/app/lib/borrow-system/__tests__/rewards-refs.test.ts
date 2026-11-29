import { describe, expect, it, vi } from "vitest"
import { zeroAddress, type PublicClient } from "viem"
import { rememberConfirmedPledge } from "@/app/lib/borrow-system/chain-refs"
import { createBorrowAccountDiscovery, rewardsDeps, rewardsMarkets } from "@/app/lib/borrow-system/use-chain-borrow-positions"

const USDC = "0x00000000000000000000000000000000000000E1"
const refs = {
  lenses: [{ chainId: 31337, lens: "0x00000000000000000000000000000000000000d1" }],
  accounts: [],
  debtReserves: [],
  markets: [
    { chainId: 31337, marketId: "7", spoke: "0xaa", poolSlug: "weth-usdc", tokens: ["0xweth", USDC], tokenDecimals: [18, 6] },
    { chainId: 31337, marketId: "8", spoke: "0xaa", poolSlug: "old" },
  ],
  tokenPrices: [{ chainId: 31337, token: USDC.toLowerCase(), priceUsd8: "100000000" }],
}

describe("rewards inputs from borrowAccounts", () => {
  it("lists only markets with their pool tokens", () => {
    expect(rewardsMarkets(refs)).toEqual([{ chainId: 31337, marketId: "7", tokens: ["0xweth", USDC], tokenDecimals: [18, 6] }])
  })

  it("prices a pool token on its chain, case-insensitively, and nothing else", () => {
    const deps = rewardsDeps(refs)
    expect(deps.priceUsd8(31337, USDC)).toBe(100_000_000n)
    expect(deps.priceUsd8(31338, USDC)).toBeNull()
    expect(deps.priceUsd8(31337, "0xweth")).toBeNull()
    expect(deps.lenses).toBe(refs.lenses)
  })
})

const wallet = "0x0000000000000000000000000000000000000001"
const proxy = "0x0000000000000000000000000000000000000002"
const otherWallet = "0x0000000000000000000000000000000000000003"
const market = { chainId: 31337, integrationId: 4, marketId: "7", spoke: "0x123", poolSlug: "v2-wbtc-usdc" }
const adapter = { chainId: 31337, integrationId: 4, aaveAdapter: "0xAda4", lpVault: "0x1", riskModule: "0x2" }
const catalog = { ...refs, adapters: [adapter], markets: [...refs.markets, market] }

function discoveryWith(readContract: ReturnType<typeof vi.fn>, owner = wallet) {
  return createBorrowAccountDiscovery(owner, () => ({ readContract: readContract as PublicClient["readContract"] }))
}

it("discovers a faucet-funded wallet before indexing and keeps accounts scoped to the wallet", async () => {
  const readContract = vi.fn().mockResolvedValueOnce(proxy).mockResolvedValueOnce(zeroAddress)
  const discovery = discoveryWith(readContract)
  const live = await discovery.read(catalog)
  expect(live.accounts).toEqual([{ ...market, proxy }])
  expect(readContract).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    address: adapter.aaveAdapter,
    functionName: "accountOf",
    args: [wallet, 7n],
    blockTag: "latest",
  }))
  expect(await discoveryWith(readContract, otherWallet).read(catalog)).toBe(catalog)
  expect(await discovery.read(catalog)).toEqual(live)

  const indexed = { ...catalog, accounts: live.accounts }
  expect(await discovery.read(indexed)).toBe(indexed)
  expect(readContract).toHaveBeenCalledTimes(2)
})

it("finds an unindexed market even when another integration has indexed the same market ID", async () => {
  const otherMarket = { ...market, integrationId: 3, poolSlug: "v4-wbtc-usdc" }
  const otherProxy = "0x0000000000000000000000000000000000000004"
  const readContract = vi.fn().mockResolvedValue(proxy)
  const mixed = {
    ...catalog,
    adapters: [...catalog.adapters, { ...adapter, integrationId: 3, aaveAdapter: "0xAda3" }],
    markets: [...catalog.markets, otherMarket],
    accounts: [{ ...otherMarket, proxy: otherProxy }],
  }
  expect((await discoveryWith(readContract).read(mixed)).accounts).toEqual([
    ...mixed.accounts, { ...market, proxy },
  ])
  expect(readContract).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ address: adapter.aaveAdapter }))
})

it("rechecks an empty account after faucet funding or a confirmed pledge", async () => {
  const readContract = vi.fn().mockResolvedValueOnce(zeroAddress).mockResolvedValueOnce(proxy)
  const discovery = discoveryWith(readContract)
  expect(await discovery.read(catalog)).toBe(catalog)
  discovery.invalidate()
  expect((await discovery.read(catalog)).accounts).toEqual([{ ...market, proxy }])

  const hinted = vi.fn().mockResolvedValueOnce(zeroAddress).mockResolvedValueOnce(proxy)
  const withPledge = discoveryWith(hinted)
  expect(await withPledge.read(catalog)).toBe(catalog)
  rememberConfirmedPledge(wallet, market)
  const live = await withPledge.read(catalog)
  expect(live.accounts).toEqual([{ ...market, proxy }])
  await withPledge.read({ ...catalog, accounts: live.accounts })
})

it("retries a failed RPC lookup before reporting an empty wallet", async () => {
  const readContract = vi.fn().mockRejectedValueOnce(new Error("RPC unavailable")).mockResolvedValueOnce(zeroAddress)
  const discovery = discoveryWith(readContract)
  await expect(discovery.read(catalog)).rejects.toThrow("RPC unavailable")
  expect(await discovery.read(catalog)).toBe(catalog)
  expect(readContract).toHaveBeenCalledTimes(2)
})
