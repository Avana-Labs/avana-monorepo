import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Address } from "viem"
import type { UmbrellaDeployment } from "../deployment"
const mock = vi.hoisted(() => ({ read: vi.fn() }))
vi.mock("@/app/lib/chain/public-client", () => ({ chainPublicClient: () => ({ readContract: mock.read }) }))
import { readUmbrellaMarketGroup } from "../chain"
const address = (digit: string) => `0x${digit.repeat(40)}` as Address
const first: UmbrellaDeployment = {
  chainId: 31337,
  version: "draft",
  umbrella: address("1"),
  rewardsController: address("2"),
  stakeToken: address("3"),
  hub: address("4"),
  asset: address("5"),
  assetId: 1,
  spoke: address("6"),
  riskModule: address("7"),
  debtReserveId: 1,
  offsetWallet: address("8"),
}
const second = { ...first, spoke: address("9") }
beforeEach(() => {
  mock.read
    .mockReset()
    .mockImplementation(async ({ functionName, args }: { functionName: string; args?: unknown[] }) => {
      switch (functionName) {
        case "symbol":
          return "USDC"
        case "name":
          return "USD Coin"
        case "decimals":
          return 6
        case "asset":
          return first.asset
        case "totalAssets":
          return 250_000n
        case "getCooldown":
          return 1_728_000n
        case "getUnstakeWindow":
          return 172_800n
        case "getAssetData":
          return { targetLiquidity: 500_000n }
        case "getAllRewards":
          return [first.asset]
        case "getDeficitOffset":
          return args?.[2] === first.spoke ? 5n : 7n
        case "getPendingDeficit":
          return 1n
        case "getSpokeDeficitRay":
          return 0n
        case "isSpokeCovered":
          return true
        case "liquidationFeeRecipient":
          return first.offsetWallet
        case "balanceOf":
          return 100n
        case "ORACLE":
          return address("a")
        case "getReservePrice":
          return 100_000_000n
        case "calculateCurrentEmission":
          return 1n
        default:
          throw new Error(functionName)
      }
    })
})
describe("shared Umbrella staking reserve", () => {
  it("counts stake and wallet capital once while adding separate Spoke ledgers", async () => {
    const market = await readUmbrellaMarketGroup([first, second])
    expect(market.staked).toBe(250_000n)
    expect(market.target).toBe(500_000n)
    expect(market.offset).toBe(12n)
    expect(market.pending).toBe(2n)
    expect(market.offsetBalance).toBe(100n)
    expect(mock.read.mock.calls.filter(([call]) => call.functionName === "totalAssets")).toHaveLength(1)
    expect(mock.read.mock.calls.filter(([call]) => call.functionName === "balanceOf")).toHaveLength(1)
  })
  it("does not multiply coverage when configuration repeats a scope", async () => {
    expect((await readUmbrellaMarketGroup([first, first, second])).offset).toBe(12n)
  })
  it("rejects mixed assets before making any RPC read", async () => {
    await expect(readUmbrellaMarketGroup([first, { ...second, asset: address("b") }])).rejects.toThrow(
      "one staking asset",
    )
    expect(mock.read).not.toHaveBeenCalled()
  })
})
