import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { avanaActionRouterAbi } from "@avana/protocol/abis"
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, parseAbi, type Address, type Hex } from "viem"
import type { UmbrellaDeployment } from "../deployment"
import { setRouterAddresses } from "@/app/lib/routers/router-addresses"
const mock = vi.hoisted(() => ({
  read: vi.fn(),
  send: vi.fn(),
  sign: vi.fn(),
  simulate: vi.fn(),
  /** The node's batch simulation; none unless a test gives one. */
  simulateCalls: null as null | ((args: { calls: readonly { to: string; data: string }[] }) => Promise<unknown>),
  atomic: false,
  batches: [] as { to: string; data: string }[][],
  logs: [] as unknown[],
}))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({ readContract: mock.read }),
}))
vi.mock("@/app/lib/borrow-system/chain-execution-viem", () => ({
  connectedBorrowWallet: async () => ({
    account: `0x${"d".repeat(40)}`,
    chainId: 31337,
    sendTransaction: mock.send,
    signTypedData: mock.sign,
    ...(mock.atomic
      ? {
          batch: {
            mode: "atomic",
            queued: [],
            after: [],
            sendCalls: async (calls: { to: string; data: string }[]) => (mock.batches.push([...calls]), "batch-1"),
            waitForCalls: async () => ({ status: "success", hashes: [`0x${"e".repeat(64)}`] }),
          },
        }
      : {}),
  }),
  viemRouterChain: () => ({
    readContract: mock.read,
    latestBlockTimestamp: async () => 1_000n,
    call: mock.simulate,
    simulateCalls: async (args: { calls: readonly { to: string; data: string }[] }) => (mock.simulateCalls ? mock.simulateCalls(args) : null),
    waitForReceipt: async () => ({ status: "success", logs: mock.logs }),
  }),
}))
import { estimateUmbrellaActionGas, readUmbrellaMarketGroup, sendUmbrellaAction } from "../chain"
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
const ROUTER = address("a")
const PERMIT2 = "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as Hex

describe("Umbrella actions through the action router", () => {
  const account = address("d")
  let sent: { to: Address; data: Hex }[] = []
  let signed: { primaryType: string; message: Record<string, unknown> }[] = []
  const routerCall = () => {
    expect(sent.filter((tx) => tx.to === ROUTER)).toHaveLength(1)
    return decodeFunctionData({ abi: avanaActionRouterAbi, data: sent.find((tx) => tx.to === ROUTER)!.data })
  }
  beforeEach(() => {
    setRouterAddresses([{ chainId: 31337, borrowRouter: address("b"), actionRouter: ROUTER, permit2: PERMIT2 }])
    sent = []
    signed = []
    mock.send.mockReset().mockImplementation(async (tx: { to: Address; data: Hex }) => {
      sent.push(tx)
      return `0x${sent.length.toString(16).padStart(64, "0")}`
    })
    mock.sign.mockReset().mockImplementation(async (request: { primaryType: string; message: Record<string, unknown> }) => {
      signed.push(request)
      return SIG
    })
    mock.simulate.mockReset().mockResolvedValue({ ok: true, data: "0x" })
    mock.read.mockImplementation(async ({ address: to, functionName, args }: { address: Address; functionName: string; args?: unknown[] }) => {
      switch (functionName) {
        case "decimals":
          return 6
        case "allowance":
          // Permit2 holds the hub asset and share allowances; the router holds none.
          return args?.[1] === PERMIT2 ? 2n ** 255n : 0n
        case "balanceOf":
          return 40n
        case "previewRedeem":
          // Stake shares and supply shares each redeem for twice their amount.
          return (args?.[0] as bigint) * 2n
        case "convertToShares":
          return 1_000_000_000n
        case "maxWithdraw":
          return 750_000_000n
        case "previewWithdraw":
          return (args?.[0] as bigint) / 2n
        case "maxRedeem":
          return 10n ** 12n
        case "nonces":
          return 4n
        case "DOMAIN_SEPARATOR":
          throw new Error("none")
        case "eip712Domain":
          return to === first.stakeToken ? ["0x0f", "Stake USDC", "1"] : ["0x0f", "RewardsDistributor", "1"]
        case "calculateCurrentUserRewards":
          return [
            [first.asset, address("b")],
            [3_000_000_000n, 9_000n],
          ]
        default:
          throw new Error(functionName)
      }
    })
  })
  afterEach(() => setRouterAddresses([]))

  it("stakes in one transaction: the amount and 10 bps of it in the hub asset, one Permit2 signature", async () => {
    const { hash, executedAmount } = await sendUmbrellaAction(first, account, "stake", 1_000_000_000n, () => {}, 100_000_000n)
    expect(executedAmount).toBeUndefined()
    expect(hash).toBe(`0x${"1".padStart(64, "0")}`)
    expect(sent).toHaveLength(1)
    expect(signed.map((s) => s.primaryType)).toEqual(["PermitBatchTransferFrom"])
    const call = routerCall()
    expect(call.functionName).toBe("stake")
    const [stakeToken, fromShares, amount, fee, pull] = call.args as readonly [Address, boolean, bigint, bigint, { permit2: { permitted: unknown[] } }]
    expect([stakeToken, fromShares, amount, fee]).toEqual([first.stakeToken, false, 1_000_000_000n, 1_000_000n])
    expect(pull.permit2.permitted).toEqual([
      { token: first.asset, amount: 1_000_000_000n },
      { token: first.asset, amount: 1_000_000n },
    ])
  })

  it("stakes every supply share the wallet holds, the fee in the hub asset they redeem for", async () => {
    await sendUmbrellaAction(first, account, "stakeSupply", 0n, () => {})
    const call = routerCall()
    expect(call.args.slice(0, 4)).toEqual([first.stakeToken, true, 40n, 0n])
    // 10 bps of the 80 units the shares redeem for rounds down to zero: the fee leg drops out.
    expect((call.args[4] as { permit2: { permitted: unknown[] } }).permit2.permitted).toEqual([
      { token: getAddress(first.tokenizationSpoke), amount: 40n },
    ])
  })

  it("unstakes with the stake token permit for the router and 10 bps of the hub asset redeemed", async () => {
    await sendUmbrellaAction(first, account, "unstake", 2_000_000_000n, () => {})
    expect(signed.map((s) => s.primaryType)).toEqual(["Permit"])
    expect(signed[0]!.message).toMatchObject({ spender: ROUTER, value: 375_000_000n })
    const call = routerCall()
    expect(call.functionName).toBe("unstake")
    const [stakeToken, stakeShares, toShares, fee, permit] = call.args as readonly [Address, bigint, boolean, bigint, { token: Address; value: bigint }]
    // maxWithdraw caps the request at 750 supply shares: 375 stake shares, which redeem for 1,500 of the hub asset.
    expect([stakeToken, stakeShares, toShares, fee]).toEqual([first.stakeToken, 375_000_000n, false, 1_500_000n])
    expect(permit).toMatchObject({ token: first.stakeToken, value: 375_000_000n })
  })

  it("reads the amount the chain moved for the receipt: a stake's pull less its fee, an unstake's payout plus its fee", async () => {
    const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
    const transfer = (from: Address, to: Address, value: bigint) => ({
      address: first.asset,
      topics: encodeEventTopics({ abi: TRANSFER, eventName: "Transfer", args: { from, to } }),
      data: encodeAbiParameters([{ type: "uint256" }], [value]),
    })
    try {
      mock.logs = [transfer(account, ROUTER, 1_001_000_000n)]
      expect((await sendUmbrellaAction(first, account, "stake", 1_000_000_000n, () => {}, 100_000_000n)).executedAmount).toBe(1_000_000_000n)
      // The request asked for 2,000; the Spoke paid out 1,500 less the 1.5 fee.
      mock.logs = [transfer(ROUTER, account, 1_498_500_000n)]
      expect((await sendUmbrellaAction(first, account, "unstake", 2_000_000_000n, () => {})).executedAmount).toBe(1_500_000_000n)
    } finally {
      mock.logs = []
    }
  })

  it("claims every reward with the claim permit, the fee from each reward in its own token", async () => {
    await sendUmbrellaAction(first, account, "claim", 0n, () => {})
    expect(signed.map((s) => s.primaryType)).toEqual(["ClaimAllRewards"])
    expect(signed[0]!.message).toMatchObject({ asset: first.stakeToken, user: account, receiver: ROUTER, caller: ROUTER, nonce: 4n })
    const call = routerCall()
    expect(call.functionName).toBe("claimRewards")
    expect(call.args[0]).toBe(first.stakeToken)
    expect(call.args[3]).toEqual([3_000_000n, 9n])
  })

  it("stakes and unstakes in one window from an atomic wallet: an exact approval and the router call, no signature", async () => {
    mock.atomic = true
    mock.batches = []
    try {
      await sendUmbrellaAction(first, account, "stake", 1_000_000_000n, () => {}, 100_000_000n)
      await sendUmbrellaAction(first, account, "unstake", 2_000_000_000n, () => {})
    } finally {
      mock.atomic = false
    }
    expect(signed).toEqual([])
    expect(sent).toEqual([])
    expect(mock.batches.map((calls) => calls.map((c) => c.to))).toEqual([
      [first.asset, ROUTER],
      [first.stakeToken, ROUTER],
    ])
    const approve = parseAbi(["function approve(address spender, uint256 amount)"])
    expect(decodeFunctionData({ abi: approve, data: mock.batches[0]![0]!.data as Hex }).args).toEqual([getAddress(ROUTER), 1_001_000_000n])
    expect(decodeFunctionData({ abi: approve, data: mock.batches[1]![0]!.data as Hex }).args).toEqual([getAddress(ROUTER), 375_000_000n])
  })

  it("reads the review's network fee from the same calls the atomic send puts in its batch, sending nothing", async () => {
    mock.atomic = true
    mock.batches = []
    const simulated: (readonly { to: string; data: string }[])[] = []
    mock.simulateCalls = async ({ calls }) => {
      simulated.push(calls)
      return { ok: true, data: "0x", gasUsed: 0n, gasUsedByCall: calls.map(() => 150_000n) }
    }
    try {
      await sendUmbrellaAction(first, account, "stake", 1_000_000_000n, () => {}, 100_000_000n)
      const units = await estimateUmbrellaActionGas(first, account, "stake", 1_000_000_000n, 100_000_000n)
      // An approval and the router call: two calls, but sent here by a wallet that signs its setup (no batch planned).
      expect(units).toBe(300_000)
    } finally {
      mock.atomic = false
      mock.simulateCalls = null
    }
    expect(simulated.at(-1)).toEqual(mock.batches[0]!.map(({ to, data }) => ({ to, data })))
    expect(mock.batches).toHaveLength(1)
    expect(signed).toEqual([])
    expect(sent).toEqual([])
  })

  it("reads the cooldown's network fee from its one direct call", async () => {
    const estimated: { to: string; data: string }[] = []
    mock.simulateCalls = async ({ calls }) => {
      estimated.push(...calls)
      return { ok: true, data: "0x", gasUsed: 0n, gasUsedByCall: [88_000n] }
    }
    try {
      expect(await estimateUmbrellaActionGas(first, account, "cooldown", 0n)).toBe(88_000)
    } finally {
      mock.simulateCalls = null
    }
    expect(estimated.map((call) => call.to)).toEqual([first.stakeToken])
    expect(sent).toEqual([])
  })

  it("keeps the usual figure when the node can read no gas", async () => {
    expect(await estimateUmbrellaActionGas(first, account, "stake", 1_000_000_000n, 100_000_000n)).toBeNull()
    expect(sent).toEqual([])
    expect(signed).toEqual([])
  })

  it("sends nothing when the router call does not simulate", async () => {
    mock.simulate.mockResolvedValue({ ok: false, error: new Error("FeeAboveCap") })
    await expect(sendUmbrellaAction(first, account, "stake", 1_000_000_000n, () => {})).rejects.toThrow()
    expect(sent).toEqual([])
  })

  it("sends the cooldown and a leftover supply redemption as direct calls, with no fee", async () => {
    await sendUmbrellaAction(first, account, "cooldown", 0n, () => {})
    await sendUmbrellaAction(first, account, "withdrawSupply", 0n, () => {})
    expect(sent.map((tx) => tx.to)).toEqual([first.stakeToken, first.tokenizationSpoke])
    const { functionName, args } = decodeFunctionData({
      abi: parseAbi(["function redeem(uint256 shares, address receiver, address owner) returns (uint256)"]),
      data: sent[1]!.data,
    })
    expect([functionName, args[0]]).toEqual(["redeem", 40n])
    expect(signed).toEqual([])
  })

  it("reports the cooldown's wallet step, so the card moves on from Confirm in wallet once the wallet sends it", async () => {
    const { resetWalletStepProgress, walletStepProgress } = await import("@/app/lib/routers/wallet-steps")
    resetWalletStepProgress()
    await sendUmbrellaAction(first, account, "cooldown", 0n, () => {})
    expect(walletStepProgress()).toEqual([
      { kind: "transaction", phase: "waiting" },
      { kind: "transaction", phase: "done" },
    ])
    resetWalletStepProgress()
    await sendUmbrellaAction(first, account, "withdrawSupply", 0n, () => {})
    expect(walletStepProgress().map((event) => event.phase)).toEqual(["waiting", "done"])
  })
})
