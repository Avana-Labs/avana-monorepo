import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { decodeFunctionData, parseAbi, type Address, type Hex } from "viem"
import type { UmbrellaDeployment } from "../deployment"
const mock = vi.hoisted(() => ({ read: vi.fn(), send: vi.fn(), sendCalls: vi.fn(), atomic: false }))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({
    readContract: mock.read,
    waitForTransactionReceipt: async () => ({ status: "success" }),
    // The batch simulation: every call succeeds.
    simulateCalls: async ({ calls }: { calls: unknown[] }) => ({ results: calls.map(() => ({ status: "success" })) }),
    call: async () => ({}),
  }),
}))
vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({
  connectedBorrowWallet: async () =>
    mock.atomic
      ? {
          account: `0x${"d".repeat(40)}`,
          sendTransaction: mock.send,
          supportsAtomicBatch: async () => true,
          sendCalls: mock.sendCalls,
          waitForCalls: async () => ({ status: "success", hash: `0x${"e".repeat(64)}` }),
        }
      : { account: `0x${"d".repeat(40)}`, sendTransaction: mock.send },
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

describe("front-end fee leg with an atomic wallet (Q-409)", () => {
  const account = address("d")
  const RECIPIENT = address("f")
  const transfer = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"])
  let batches: { to: Address; data?: Hex }[][] = []
  beforeEach(() => {
    mock.atomic = true
    batches = []
    mock.sendCalls.mockReset().mockImplementation(async (calls: { to: Address; data?: Hex }[]) => {
      batches.push(calls)
      return { id: "batch-1" }
    })
    mock.send.mockReset()
    mock.read.mockImplementation(async ({ functionName, args }: { functionName: string; args?: unknown[] }) => {
      switch (functionName) {
        case "decimals":
          return 6
        case "feeRecipient":
          return RECIPIENT
        case "allowance":
          return 0n
        case "previewDeposit":
          return 500_000_000n
        case "previewRedeem":
          return (args?.[0] as bigint) * 2n
        case "convertToShares":
          return 1_000_000_000n
        case "maxWithdraw":
          return 750_000_000n
        case "calculateCurrentUserRewards":
          return [
            [first.asset, address("b")],
            [3_000_000_000n, 9n],
          ]
        default:
          throw new Error(functionName)
      }
    })
  })
  const feeOf = (call: { to: Address; data?: Hex }) => {
    const { functionName, args } = decodeFunctionData({ abi: transfer, data: call.data! })
    return [call.to, functionName, args[0].toLowerCase(), args[1]]
  }

  it("stakes in one batch with 10 bps of the amount paid first, in the hub asset, to the RiskModule's recipient", async () => {
    const hash = await sendUmbrellaAction(first, account, "stake", 1_000_000_000n, () => {}, 100_000_000n)
    expect(hash).toBe(`0x${"e".repeat(64)}`)
    expect(mock.send).not.toHaveBeenCalled()
    const [calls] = batches
    expect(calls!.map((c) => c.to)).toEqual([
      first.asset,
      first.asset,
      first.tokenizationSpoke,
      first.tokenizationSpoke,
      first.stakeToken,
    ])
    expect(feeOf(calls![0]!)).toEqual([first.asset, "transfer", RECIPIENT, 1_000_000n])
    const stake = decodeFunctionData({
      abi: parseAbi(["function deposit(uint256 assets, address receiver) returns (uint256)"]),
      data: calls![4]!.data!,
    })
    expect(stake.args[0]).toBe(500_000_000n) // the shares the supply mints
  })

  it("unstakes the shares the withdraw returns and pays 10 bps of the redeemed assets last", async () => {
    await sendUmbrellaAction(first, account, "unstake", 2_000_000_000n, () => {})
    const [calls] = batches
    expect(calls!.map((c) => c.to)).toEqual([first.stakeToken, first.tokenizationSpoke, first.asset])
    const redeem = decodeFunctionData({
      abi: parseAbi(["function redeem(uint256 shares, address receiver, address owner) returns (uint256)"]),
      data: calls![1]!.data!,
    })
    expect(redeem.args[0]).toBe(750_000_000n) // capped at maxWithdraw
    expect(feeOf(calls![2]!)).toEqual([first.asset, "transfer", RECIPIENT, 1_500_000n]) // 10 bps of 1,500 redeemed
  })

  it("charges a reward claim on the rewards paid in the hub asset only, last", async () => {
    await sendUmbrellaAction(first, account, "claim", 0n, () => {})
    const [calls] = batches
    expect(calls!.map((c) => c.to)).toEqual([first.rewardsController, first.asset])
    expect(feeOf(calls![1]!)).toEqual([first.asset, "transfer", RECIPIENT, 3_000_000n])
  })

  it("sends the cooldown alone, with no fee", async () => {
    mock.send.mockImplementation(async () => `0x${"1".repeat(64)}`)
    await sendUmbrellaAction(first, account, "cooldown", 0n, () => {})
    expect(batches).toEqual([])
    expect(mock.send).toHaveBeenCalledTimes(1)
  })

  afterEach(() => {
    mock.atomic = false
  })
})
