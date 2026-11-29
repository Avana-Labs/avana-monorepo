import { describe, expect, it, vi } from "vitest"
import type { PublicClient } from "viem"
import { rememberConfirmedPledge } from "@/app/lib/borrow-system/chain-refs"
import { rewardsDeps, rewardsMarkets, withConfirmedPledgeAccounts } from "@/app/lib/borrow-system/use-chain-borrow-positions"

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

it("discovers a newly pledged account at the chain head until it is indexed", async () => {
  const wallet = "0x0000000000000000000000000000000000000001"
  const proxy = "0x0000000000000000000000000000000000000002"
  const market = { chainId: 31337, integrationId: 4, marketId: "7", spoke: "0x123", poolSlug: "v2-wbtc-usdc" }
  const adapter = { chainId: 31337, integrationId: 4, aaveAdapter: "0xAda", lpVault: "0x1", riskModule: "0x2" }
  const catalog = { ...refs, adapters: [adapter], markets: [...refs.markets, market] }
  const readContract = vi.fn().mockResolvedValue(proxy)
  const clientFor = () => ({ readContract: readContract as PublicClient["readContract"] })

  rememberConfirmedPledge(wallet, market)

  const live = await withConfirmedPledgeAccounts(wallet, catalog, clientFor)
  expect(live.accounts).toEqual([{ ...market, proxy }])
  expect(readContract).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    address: adapter.aaveAdapter,
    functionName: "accountOf",
    args: [wallet, 7n],
    blockTag: "latest",
  }))
  const otherWallet = "0x0000000000000000000000000000000000000003"
  expect(await withConfirmedPledgeAccounts(otherWallet, catalog, clientFor)).toBe(catalog)

  const indexed = { ...catalog, accounts: live.accounts }
  expect(await withConfirmedPledgeAccounts(wallet, indexed, clientFor)).toBe(indexed)
  expect(await withConfirmedPledgeAccounts(wallet, catalog, clientFor)).toBe(catalog)
  expect(readContract).toHaveBeenCalledTimes(1)
})
