import { avanaActionRouterAbi } from "@avana/protocol/abis"
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, formatUnits, getAddress, maxUint256, parseAbi, type Address, type Hex, type Log } from "viem"
import { describe, expect, it, vi } from "vitest"
import type { BorrowChain, BorrowWallet } from "@/app/lib/borrow-system/chain-execution"
import { executeLendOnChain, previewLendOnChain, WITHDRAW_ONE_SPOKE } from "@/app/lib/lend-system/chain-execution"
import type { LendHubAssetRef } from "@/app/lib/lend-system/chain-lend-refs"
import type { LendTransactionIntent } from "@/app/lib/lend-system/contracts"
import { emptyLendSystemState } from "@/app/lib/lend-system/market-hydration"
import { DEFAULT_FEE_RULES } from "@/convex/lib/fees"
import { BATCH_OVERHEAD_GAS_UNITS, TRANSACTION_BASE_GAS, liveActionGasUnits } from "@/app/lib/routers/live-gas"

const WALLET = getAddress("0x00000000000000000000000000000000000000c1")
const USDC = getAddress("0x00000000000000000000000000000000000000e1")
const SPOKE_A = getAddress("0x00000000000000000000000000000000000000a1")
const SPOKE_B = getAddress("0x00000000000000000000000000000000000000a2")
const ACTION_ROUTER = getAddress("0x00000000000000000000000000000000000000a9")
const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
const HASH = `0x${"ab".repeat(32)}` as const
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1c` as const

const asset: LendHubAssetRef = {
  chainId: 31337,
  slug: "ethereum-usdc",
  underlying: USDC,
  decimals: 6,
  priceUsd8: "100000000",
  lendReserves: [
    { spoke: SPOKE_A, reserveId: "1" },
    { spoke: SPOKE_B, reserveId: "2" },
  ],
}

function harness(supplied: Record<string, bigint> = {}, opts: { managerApproved?: boolean; permit2Allowance?: bigint } = {}) {
  const sent: { to: Address; data: Hex }[] = []
  const signed: { primaryType: string; message: Record<string, unknown> }[] = []
  const chain: BorrowChain = {
    readContract: vi.fn(async ({ address, functionName, args }: { address: Address; functionName: string; args?: readonly unknown[] }) => {
      if (functionName === "getUserSuppliedAssets") return supplied[address] ?? 0n
      if (functionName === "isPositionManager") return opts.managerApproved ?? true
      if (functionName === "nonces") return 3n
      if (functionName === "allowance") return args?.[1] === PERMIT2 ? (opts.permit2Allowance ?? 2n ** 255n) : 0n
      if (functionName === "DOMAIN_SEPARATOR" || functionName === "eip712Domain") throw new Error("none")
      throw new Error(`unexpected read ${functionName}`)
    }) as never,
    latestBlockTimestamp: async () => 1_000n,
    call: async () => ({ ok: true, data: "0x" }),
    waitForReceipt: async () => ({ status: "success", logs: [] }),
  }
  const wallet: BorrowWallet = {
    account: WALLET,
    chainId: 31337,
    sendTransaction: async (call) => {
      sent.push(call)
      return HASH
    },
    signTypedData: async (request) => {
      signed.push(request)
      return SIG
    },
  }
  const onConfirmed = vi.fn()
  const deps = {
    hubAssets: () => [asset],
    chain: () => chain,
    wallet: async () => wallet,
    state: () => emptyLendSystemState(WALLET),
    routers: () => ({ chainId: 31337, borrowRouter: getAddress("0x00000000000000000000000000000000000000b1"), actionRouter: ACTION_ROUTER, permit2: PERMIT2 }),
    onConfirmed,
    rules: DEFAULT_FEE_RULES,
    now: () => 5,
    permit2Nonce: () => 7n,
  }
  return { deps, sent, signed, onConfirmed }
}

const intent = (over: Partial<LendTransactionIntent>): LendTransactionIntent => ({
  id: "intent-1",
  actionType: "deposit",
  walletId: WALLET,
  marketId: "ethereum-usdc",
  requestedAt: 0,
  simulated: false,
  ...over,
})

const withdrawIntent = (withdrawAmount: number) =>
  intent({ actionType: "withdraw", payload: { type: "withdraw", walletId: WALLET, marketId: "ethereum-usdc", positionId: "p", withdrawAmount } })

const routerCall = (sent: { to: Address; data: Hex }[]) => {
  expect(sent.map((c) => c.to)).toEqual([ACTION_ROUTER])
  return decodeFunctionData({ abi: avanaActionRouterAbi, data: sent[0]!.data })
}

describe("executeLendOnChain through the action router", () => {
  it("supplies in one transaction, the amount and the fee in one Permit2 signature", async () => {
    const { deps, sent, signed, onConfirmed } = harness()
    deps.hubAssets = () => [{ ...asset, lendReserves: [asset.lendReserves[0]!] }]
    const r = await executeLendOnChain(deps, intent({ payload: { type: "deposit", walletId: WALLET, marketId: "ethereum-usdc", depositAmount: 1_000 } }))
    expect(r.receipt).toMatchObject({ status: "success", hash: HASH, feeIncluded: true })
    expect(signed.map((s) => s.primaryType)).toEqual(["PermitBatchTransferFrom"])
    const call = routerCall(sent)
    expect(call.functionName).toBe("supply")
    const [spoke, reserveId, amount, fee, approval, pull] = call.args as readonly [Address, bigint, bigint, bigint, { signature: Hex }, { permit2: { permitted: unknown[] } }]
    expect([spoke, reserveId, amount, fee]).toEqual([SPOKE_A, 1n, 1_000_000_000n, 1_000_000n]) // 10 bps of 1,000 USDC
    expect(approval.signature).toBe("0x")
    expect(pull.permit2.permitted).toEqual([
      { token: USDC, amount: 1_000_000_000n },
      { token: USDC, amount: 1_000_000n },
    ])
    expect(onConfirmed).toHaveBeenCalledTimes(1)
  })

  it("carries the signed position-manager approval on the first action on a Spoke", async () => {
    const { deps, sent, signed } = harness({}, { managerApproved: false })
    deps.hubAssets = () => [{ ...asset, lendReserves: [asset.lendReserves[0]!] }]
    await executeLendOnChain(deps, intent({ payload: { type: "deposit", walletId: WALLET, marketId: "ethereum-usdc", depositAmount: 1 } }))
    expect(signed.map((s) => s.primaryType)).toEqual(["SetUserPositionManagers", "PermitBatchTransferFrom"])
    expect(signed[0]!.message).toMatchObject({ onBehalfOf: WALLET, updates: [{ positionManager: ACTION_ROUTER, approve: true }], nonce: 3n })
    const approval = routerCall(sent).args[4] as { nonce: bigint; signature: Hex }
    expect(approval).toMatchObject({ nonce: 3n, signature: SIG })
  })

  it("withdraws from the one reserve that holds the amount, the fee taken from the assets", async () => {
    const { deps, sent, signed } = harness({ [SPOKE_A]: 300_000_000n, [SPOKE_B]: 500_000_000n })
    await executeLendOnChain(deps, withdrawIntent(400))
    expect(signed).toEqual([])
    const call = routerCall(sent)
    expect(call.functionName).toBe("withdraw")
    expect(call.args.slice(0, 4)).toEqual([SPOKE_B, 2n, 400_000_000n, 400_000n])
  })

  it("supplies exact base units: 0.1 of an 18-decimal token, a 6-decimal amount and a large one", async () => {
    const weth = { ...asset, decimals: 18, lendReserves: [asset.lendReserves[0]!] }
    const usdc = { ...asset, lendReserves: [asset.lendReserves[0]!] }
    // (0.1).toFixed(18) is "0.100000000000000006": 6 wei more than a wallet holding exactly 0.1 can send.
    const cases = [
      [weth, 0.1, 100_000_000_000_000_000n],
      [usdc, 570.67, 570_670_000n],
      [usdc, 123_456_789.123456, 123_456_789_123_456n],
    ] as const
    for (const [hubAsset, depositAmount, units] of cases) {
      const { deps, sent } = harness()
      deps.hubAssets = () => [hubAsset]
      const payload = { type: "deposit", walletId: WALLET, marketId: "ethereum-usdc", depositAmount } as const
      await executeLendOnChain(deps, intent({ payload }))
      expect(routerCall(sent).args[2]).toBe(units)
    }
  })

  it("withdraws the whole 18-decimal supply for its exact amount, and for the number that stands for it", async () => {
    const weth = { ...asset, decimals: 18, lendReserves: [asset.lendReserves[0]!] }
    // Exactly 0.1: toFixed asked 6 wei over the supply, which was refused.
    const exact = harness({ [SPOKE_A]: 100_000_000_000_000_000n })
    exact.deps.hubAssets = () => [weth]
    await executeLendOnChain(exact.deps, withdrawIntent(0.1))
    expect(routerCall(exact.sent).args.slice(0, 3)).toEqual([SPOKE_A, 1n, maxUint256])
    // More digits than a number keeps: 0.123456789012345678 reads as 0.12345678901234568, 2 wei over the supply.
    const supplied = 123_456_789_012_345_678n
    const long = harness({ [SPOKE_A]: supplied })
    long.deps.hubAssets = () => [weth]
    await executeLendOnChain(long.deps, withdrawIntent(Number(formatUnits(supplied, 18))))
    expect(routerCall(long.sent).args.slice(0, 3)).toEqual([SPOKE_A, 1n, maxUint256])
    // The preview takes the same request as the whole supply, not as more than is withdrawable.
    const preview = harness({ [SPOKE_A]: supplied })
    preview.deps.hubAssets = () => [weth]
    const market = { chainId: 31337, availableLiquidity: 1_000, totalApy: 0, asset: { symbol: "WETH" } }
    preview.deps.state = () => ({ ...emptyLendSystemState(WALLET), markets: { "ethereum-usdc": market as never } })
    const shown = await previewLendOnChain(preview.deps, withdrawIntent(Number(formatUnits(supplied, 18))))
    expect(shown).toMatchObject({ allowed: true, validationErrors: [] })
  })

  it("refuses an amount no single Spoke holds, and one above the supplied balance, before sending", async () => {
    const spread = harness({ [SPOKE_A]: 300_000_000n, [SPOKE_B]: 500_000_000n })
    expect((await executeLendOnChain(spread.deps, withdrawIntent(600))).receipt).toMatchObject({ status: "failed", error: WITHDRAW_ONE_SPOKE })
    const over = harness({ [SPOKE_A]: 300_000_000n })
    expect((await executeLendOnChain(over.deps, withdrawIntent(301))).receipt).toMatchObject({ status: "failed", error: "The amount exceeds your supplied balance." })
    expect([...spread.sent, ...over.sent]).toEqual([])
  })

  it("shows the market's own rate when there is no wallet to read, never 0.00%", async () => {
    const { deps } = harness()
    const state = emptyLendSystemState(WALLET)
    deps.state = () => ({ ...state, markets: { "ethereum-usdc": { totalApy: 0.0242 } as never } })
    const shown = await previewLendOnChain(
      deps,
      intent({ walletId: "guest-wallet", payload: { type: "deposit", walletId: "guest-wallet", marketId: "ethereum-usdc", depositAmount: 1_000 } }),
    )
    expect(shown).toMatchObject({ allowed: false, validationErrors: ["Connect a wallet to continue."] })
    expect([shown.before.currentApy, shown.after.currentApy]).toEqual([0.0242, 0.0242])
  })
})

const TRANSFER = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"])
const transfer = (token: Address, from: Address, to: Address, value: bigint) =>
  ({ address: token, topics: encodeEventTopics({ abi: TRANSFER, eventName: "Transfer", args: { from, to } }), data: encodeAbiParameters([{ type: "uint256" }], [value]) }) as unknown as Log

describe("a lend receipt's amount", () => {
  it("reads what the chain moved: the deposit's pull less its fee, the withdrawal's payout plus its fee", async () => {
    const deposit = harness()
    deposit.deps.hubAssets = () => [{ ...asset, lendReserves: [asset.lendReserves[0]!] }]
    const chain = deposit.deps.chain()
    // The wallet paid 998.5 USDC and the 1 USDC fee: a balance that fell short of the reviewed 1,000.
    chain.waitForReceipt = async () => ({ status: "success", logs: [transfer(USDC, WALLET, ACTION_ROUTER, 999_500_000n)] })
    const supplied = await executeLendOnChain(deposit.deps, intent({ payload: { type: "deposit", walletId: WALLET, marketId: "ethereum-usdc", depositAmount: 1_000 } }))
    expect(supplied.receipt.executedAmount).toBe(998.5)
    expect(supplied.historyItem.amount).toBe(998.5)

    const withdrawal = harness({ [SPOKE_A]: 300_000_000n, [SPOKE_B]: 500_000_000n })
    withdrawal.deps.chain().waitForReceipt = async () => ({ status: "success", logs: [transfer(USDC, ACTION_ROUTER, WALLET, 399_600_000n)] })
    expect((await executeLendOnChain(withdrawal.deps, withdrawIntent(400))).receipt.executedAmount).toBe(400)
  })

  it("keeps the reviewed amount when the logs show no transfer of the asset", async () => {
    const { deps } = harness({ [SPOKE_A]: 300_000_000n, [SPOKE_B]: 500_000_000n })
    const r = await executeLendOnChain(deps, withdrawIntent(400))
    expect(r.receipt.executedAmount).toBeUndefined()
    expect(r.historyItem.amount).toBe(400)
  })
})

describe("executeLendOnChain from a wallet with a call queue", () => {
  function queued(deps: ReturnType<typeof harness>["deps"], mode: "atomic" | "sequential") {
    const batches: { to: Address; data: Hex }[][] = []
    const wallet = async () => {
      const single = await deps.wallet()
      return {
        ...single,
        batch:
          mode === "atomic"
            ? {
                mode,
                queued: [],
                after: [],
                sendCalls: async (calls: readonly { to: Address; data: Hex }[]) => (batches.push([...calls]), "batch-1"),
                waitForCalls: async () => ({ status: "success" as const, hashes: [HASH as Hex] }),
              }
            : { mode, queued: [], after: [] },
      } satisfies BorrowWallet
    }
    return { deps: { ...deps, wallet }, batches }
  }
  const deposit = intent({ payload: { type: "deposit", walletId: WALLET, marketId: "ethereum-usdc", depositAmount: 1_000 } })

  it("sends a first deposit on a Spoke as one batch: manager, exact approval, supply, revocation; no signature", async () => {
    const h = harness({}, { managerApproved: false })
    h.deps.hubAssets = () => [{ ...asset, lendReserves: [asset.lendReserves[0]!] }]
    const { deps, batches } = queued(h.deps, "atomic")
    const r = await executeLendOnChain(deps, deposit)
    expect(r.receipt.status).toBe("success")
    expect(h.signed).toEqual([])
    expect(h.sent).toEqual([])
    expect(batches).toHaveLength(1)
    expect(batches[0]!.map((c) => c.to)).toEqual([SPOKE_A, USDC, ACTION_ROUTER, SPOKE_A])
    const supply = decodeFunctionData({ abi: avanaActionRouterAbi, data: batches[0]![2]!.data })
    expect((supply.args[4] as { signature: Hex }).signature).toBe("0x")
  })

  it("reads the review's network fee from the very batch the wallet is sent, sending and signing nothing", async () => {
    const h = harness({}, { managerApproved: false })
    h.deps.hubAssets = () => [{ ...asset, lendReserves: [asset.lendReserves[0]!] }]
    const { deps, batches } = queued(h.deps, "atomic")
    await executeLendOnChain(deps, deposit)

    const simulated: (readonly { to: Address; data: Hex }[])[] = []
    const chain = {
      ...h.deps.chain(),
      simulateCalls: vi.fn(async ({ calls }: { calls: readonly { to: Address; data: Hex }[] }) => {
        simulated.push(calls)
        return { ok: true as const, data: "0x" as const, gasUsed: 0n, gasUsedByCall: calls.map(() => 100_000n) }
      }),
    }
    const units = await liveActionGasUnits({
      account: WALLET,
      run: (wallet) => executeLendOnChain({ ...h.deps, chain: () => chain, wallet }, deposit),
      chain: () => chain,
      callMode: async () => "atomic",
    })
    expect(simulated).toEqual([batches[0]!.map(({ to, data }) => ({ to, data }))])
    expect(units).toBe(4 * 100_000 - 3 * TRANSACTION_BASE_GAS + BATCH_OVERHEAD_GAS_UNITS)
    // Only the send above reached the wallet.
    expect(batches).toHaveLength(1)
    expect(h.signed).toEqual([])
    expect(h.sent).toEqual([])
  })

  it("withdraws in one window with no signature, the manager set and revoked in the same batch", async () => {
    const h = harness({ [SPOKE_A]: 300_000_000n, [SPOKE_B]: 500_000_000n }, { managerApproved: false })
    const { deps, batches } = queued(h.deps, "atomic")
    await executeLendOnChain(deps, withdrawIntent(400))
    expect(h.signed).toEqual([])
    expect(batches[0]!.map((c) => c.to)).toEqual([SPOKE_B, ACTION_ROUTER, SPOKE_B])
  })

  it("without atomic batches, sends the same calls one by one and keeps the manager for later actions", async () => {
    const h = harness({}, { managerApproved: false })
    h.deps.hubAssets = () => [{ ...asset, lendReserves: [asset.lendReserves[0]!] }]
    const { deps } = queued(h.deps, "sequential")
    await executeLendOnChain(deps, deposit)
    expect(h.signed).toEqual([])
    expect(h.sent.map((c) => c.to)).toEqual([SPOKE_A, USDC, ACTION_ROUTER])
  })
})
