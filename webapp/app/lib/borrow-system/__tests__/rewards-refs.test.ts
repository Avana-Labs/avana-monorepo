import { describe, expect, it, vi } from "vitest"
import { zeroAddress, type PublicClient } from "viem"
import { rememberConfirmedPledge } from "@/app/lib/borrow-system/chain-refs"
import {
  createBorrowAccountDiscovery,
  readPositionFees,
  rewardsDeps,
  type ChainAccountView,
} from "@/app/lib/borrow-system/use-chain-borrow-positions"

const USDC = "0x00000000000000000000000000000000000000E1"
const refs = {
  accounts: [],
  debtReserves: [],
  markets: [
    { chainId: 31337, marketId: "7", spoke: "0xaa", poolSlug: "weth-usdc", tokens: ["0xweth", USDC], tokenDecimals: [18, 6] },
    { chainId: 31337, marketId: "8", spoke: "0xaa", poolSlug: "old" },
  ],
  tokenPrices: [{ chainId: 31337, token: USDC.toLowerCase(), priceUsd8: "100000000" }],
}

describe("rewards inputs from borrowAccounts", () => {
  it("prices a pool token on its chain, case-insensitively, and nothing else", () => {
    const deps = rewardsDeps(refs)
    expect(deps.priceUsd8(31337, USDC)).toBe(100_000_000n)
    expect(deps.priceUsd8(31338, USDC)).toBeNull()
    expect(deps.priceUsd8(31337, "0xweth")).toBeNull()
  })
})

describe("the pledged positions' uncollected fees, from the LP vault", () => {
  const KEY_A = `0x${"0".repeat(62)}0a` as const
  const KEY_B = `0x${"0".repeat(62)}0b` as const
  const PROXY = "0x0000000000000000000000000000000000000002"
  const pool = { chainId: 31337, integrationId: 4, marketId: "7", spoke: "0xaa", poolSlug: "weth-usdc", tokens: ["0xweth", USDC], tokenDecimals: [18, 6] }
  const feeRefs = {
    ...refs,
    adapters: [{ chainId: 31337, integrationId: 4, aaveAdapter: "0xAda4", lpVault: "0x00000000000000000000000000000000000000f1", riskModule: "0x2" }],
    accounts: [{ ...pool, proxy: PROXY }],
    markets: [pool],
  }
  const views = [{ chainId: 31337, view: { proxy: PROXY, positions: [{ key: KEY_A }, { key: KEY_B }] } }] as unknown as ChainAccountView[]

  it("values what collectFees would pay per NFT (feesOf), leaving out NFTs with nothing to collect", async () => {
    const reads: { address: string; functionName: string; args?: readonly unknown[] }[] = []
    const deps = {
      ...rewardsDeps(feeRefs),
      chain: () => ({
        readContract: async (call: { address: string; functionName: string; args?: readonly unknown[] }) => {
          reads.push(call)
          // 1 WETH (unpriced: counts 0) and 2 USDC on A; nothing on B.
          return call.args?.[0] === KEY_A ? [10n ** 18n, 2_000_000n] : [0n, 0n]
        },
      }),
    }
    expect(await readPositionFees(feeRefs, views, deps)).toEqual([
      { id: `fees:31337:4:7:${KEY_A}`, positionKey: KEY_A, marketId: "weth-usdc", claimableUsd6: 2_000_000n, earnedUsd6: 2_000_000n },
    ])
    expect(reads.map((r) => [r.address, r.functionName])).toEqual([
      ["0x00000000000000000000000000000000000000f1", "feesOf"],
      ["0x00000000000000000000000000000000000000f1", "feesOf"],
    ])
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
