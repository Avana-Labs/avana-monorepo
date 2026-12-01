import { beforeEach, describe, expect, it, vi } from "vitest"
import { decodeFunctionData, parseAbi, type Address, type Hex } from "viem"
import type { UmbrellaDeployment } from "../deployment"
const mock = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn() }))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({
    readContract: mock.read,
    waitForTransactionReceipt: async () => ({ status: "success" }),
  }),
}))
vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({
  connectedBorrowWallet: async () => ({ account: `0x${"d".repeat(40)}`, sendTransaction: mock.send }),
}))
import { readUmbrellaMarketGroup, sendUmbrellaAction } from "../chain"
const address = (digit: string) => `0x${digit.repeat(40)}` as Address
const first: UmbrellaDeployment = {
  chainId: 31337,
  version: "draft",
  umbrella: address("1"),
  rewardsController: address("2"),
  stakeToken: address("3"),
  tokenizationSpoke: address("c"),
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
          return first.tokenizationSpoke
        case "convertToAssets":
          // one supply share is worth two units of the hub asset
          return (args?.[0] as bigint) * 2n
        case "getEscrowAssets":
          return 40n
        case "deficitSettler":
          return first.umbrella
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
    expect(market.staked).toBe(500_000n)
    expect(market.target).toBe(1_000_000n)
    expect(market.offset).toBe(12n)
    expect(market.pending).toBe(2n)
    expect(market.offsetBalance).toBe(40n)
    expect(market.active).toBe(true)
    expect(mock.read.mock.calls.filter(([call]) => call.functionName === "totalAssets")).toHaveLength(1)
    expect(mock.read.mock.calls.filter(([call]) => call.functionName === "getEscrowAssets")).toHaveLength(1)
  })
  it("is inactive until liquidations settle through this Umbrella", async () => {
    const base = mock.read.getMockImplementation()!
    mock.read.mockImplementation(async (call: { functionName: string; args?: unknown[] }) =>
      call.functionName === "deficitSettler" ? address("0") : base(call),
    )
    expect((await readUmbrellaMarketGroup([first, second])).active).toBe(false)
  })
  it("rejects a stake of anything but the supply shares", async () => {
    const base = mock.read.getMockImplementation()!
    mock.read.mockImplementation(async (call: { functionName: string; args?: unknown[] }) =>
      call.functionName === "asset" ? first.asset : base(call),
    )
    await expect(readUmbrellaMarketGroup([first])).rejects.toThrow("supply shares")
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
describe("unstake", () => {
  it("redeems only the supply shares the withdraw returned, not unrelated supply", async () => {
    const account = address("d")
    let spokeShares = 1_000n
    mock.read.mockImplementation(async ({ address: to, functionName }: { address: Address; functionName: string }) => {
      if (functionName === "convertToShares") return 30n
      if (functionName === "maxWithdraw") return 50n
      if (functionName === "balanceOf" && to === first.tokenizationSpoke) return spokeShares
      throw new Error(functionName)
    })
    const sent: { to: Address; data: Hex }[] = []
    mock.send.mockReset().mockImplementation(async (tx: { to: Address; data: Hex }) => {
      sent.push(tx)
      if (tx.to === first.stakeToken) spokeShares += 30n
      return `0x${sent.length.toString(16).padStart(64, "0")}`
    })
    await sendUmbrellaAction(first, account, "unstake", 60n, () => {})
    const redeem = sent.find((tx) => tx.to === first.tokenizationSpoke)!
    const { functionName, args } = decodeFunctionData({
      abi: parseAbi(["function redeem(uint256 shares, address receiver, address owner) returns (uint256)"]),
      data: redeem.data,
    })
    expect(functionName).toBe("redeem")
    expect(args[0]).toBe(30n)
  })
})
describe("supply shares left in the wallet", () => {
  const account = address("d")
  const sent: { to: Address; data: Hex }[] = []
  beforeEach(() => {
    sent.length = 0
    mock.read.mockImplementation(async ({ address: to, functionName }: { address: Address; functionName: string }) => {
      if (functionName === "balanceOf" && to === first.tokenizationSpoke) return 40n
      if (functionName === "allowance") return 40n
      throw new Error(functionName)
    })
    mock.send.mockReset().mockImplementation(async (tx: { to: Address; data: Hex }) => {
      sent.push(tx)
      return `0x${sent.length.toString(16).padStart(64, "0")}`
    })
  })
  it("stakes every share the wallet holds", async () => {
    await sendUmbrellaAction(first, account, "stakeSupply", 0n, () => {})
    expect(sent).toHaveLength(1)
    const { functionName, args } = decodeFunctionData({
      abi: parseAbi(["function deposit(uint256 assets, address receiver) returns (uint256)"]),
      data: sent[0].data,
    })
    expect([sent[0].to, functionName, args[0]]).toEqual([first.stakeToken, "deposit", 40n])
  })
  it("redeems every share the wallet holds through the TokenizationSpoke", async () => {
    await sendUmbrellaAction(first, account, "withdrawSupply", 0n, () => {})
    const { functionName, args } = decodeFunctionData({
      abi: parseAbi(["function redeem(uint256 shares, address receiver, address owner) returns (uint256)"]),
      data: sent[0].data,
    })
    expect([sent[0].to, functionName, args[0]]).toEqual([first.tokenizationSpoke, "redeem", 40n])
  })
})
