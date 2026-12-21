import { avanaBorrowRouterAbi } from "@avana/protocol/abis"
import { describe, expect, it, vi } from "vitest"
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, getAddress, type Address, type Hex, type Log } from "viem"
import { LOOP_EXECUTOR_ABI } from "@/app/lib/loop-system/abi"
import {
  executeLoopReviewed,
  loopPositionId,
  loopRouterCall,
  parseLoopPositionId,
  parseLoopReceiptTotals,
  readV4Slot0,
  type LoopChain,
  type LoopExecutionDeps,
  type LoopRouting,
} from "@/app/lib/loop-system/chain"
import type { LoopIntent, LoopReviewedCall } from "@/app/lib/loop-system/contracts"

const WALLET = getAddress("0x00000000000000000000000000000000000000aa")
const ADAPTER = getAddress("0x00000000000000000000000000000000000000ad")
const ROUTER = getAddress("0x00000000000000000000000000000000000000b1")
const PERMIT2 = getAddress("0x000000000022D473030F116dDEE9F6B43aC78BA3")
const HOOK = getAddress("0x00000000000000000000000000000000000000f4")
const USDC = getAddress("0x00000000000000000000000000000000000000c1")
const USDT = getAddress("0x00000000000000000000000000000000000000c2")
const KEY = `0x${"0".repeat(62)}2a` as Hex
const SIG = `0x${"11".repeat(32)}${"22".repeat(32)}1b` as Hex

const intent: LoopIntent = {
  id: "loop-1",
  actionType: "loop",
  walletId: WALLET,
  marketSlug: "v4-usdc-usdt",
  positionId: loopPositionId(1, "7", KEY),
  targetLeverage: 2,
  requestedAt: 0,
}
const target = { positionKey: KEY, hook: HOOK, marketId: 7n, reserveId: 2n }
const limits = { maxFinalDebt: 10n ** 9n, minHealthFactor: 10n ** 18n, minTotalLiquidityAdded: 5n, deadline: 2_000 }
const step = { borrowAmount: 1_000n, swapAmount: 500n, minSwapOut: 490n, sqrtPriceLimitX96: 2n ** 95n, minLiquidityAdded: 7n }
const reviewed: LoopReviewedCall = {
  chainId: 1,
  router: ROUTER,
  call: loopRouterCall("loop", ADAPTER, target, { steps: [step], limits }, null),
  deadline: 2_000,
  fee: null,
}

function loopExecutedLog(): Log {
  const topics = encodeEventTopics({
    abi: LOOP_EXECUTOR_ABI,
    eventName: "LoopExecuted",
    args: { wallet: WALLET, positionKey: KEY, marketId: 7n },
  })
  const data = encodeAbiParameters(
    [
      { type: "uint256" },
      {
        type: "tuple",
        components: [
          { name: "borrowed", type: "uint256" },
          { name: "swappedIn", type: "uint256" },
          { name: "swappedOut", type: "uint256" },
          { name: "repaid", type: "uint256" },
          { name: "refundedDebt", type: "uint256" },
          { name: "refundedOther", type: "uint256" },
          { name: "liquidityAdded", type: "uint128" },
          { name: "finalDebt", type: "uint256" },
          { name: "healthFactor", type: "uint256" },
          { name: "routedIn", type: "uint256[2]" },
          { name: "routedOut", type: "uint256[2]" },
          { name: "routedRefunded", type: "uint256[2]" },
        ],
      },
    ],
    [
      3n,
      {
        borrowed: 100n,
        swappedIn: 50n,
        swappedOut: 49n,
        repaid: 1n,
        refundedDebt: 0n,
        refundedOther: 0n,
        liquidityAdded: 12_345n,
        finalDebt: 99n,
        healthFactor: 1_500_000_000_000_000_000n,
        routedIn: [0n, 0n],
        routedOut: [0n, 0n],
        routedRefunded: [0n, 0n],
      },
    ],
  )
  return { address: ADAPTER, topics: topics as Log["topics"], data } as unknown as Log
}

function deps(overrides: { latest?: bigint; callOk?: boolean; status?: "success" | "reverted"; routers?: boolean } = {}) {
  const sent: { to: Address; data: Hex }[] = []
  const signed: { primaryType: string }[] = []
  const sendTransaction = vi.fn(async (c: { to: Address; data: Hex }) => {
    sent.push(c)
    return "0xhash" as Hex
  })
  const call = vi.fn(async () =>
    overrides.callOk === false ? { ok: false as const, error: new Error("revert") } : { ok: true as const, data: "0x" as Hex },
  )
  const chain: LoopChain = {
    readContract: vi.fn(async ({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
      if (functionName === "allowance") return args?.[1] === PERMIT2 ? 2n ** 255n : 0n
      throw new Error(`unexpected read ${functionName}`)
    }) as never,
    latestBlockTimestamp: async () => overrides.latest ?? 1_000n,
    call,
    waitForReceipt: async () => ({ status: overrides.status ?? "success", logs: [loopExecutedLog()] }),
  }
  const onConfirmed = vi.fn()
  const d: LoopExecutionDeps = {
    refs: () => null,
    chain: () => chain,
    wallet: async () => ({
      account: WALLET,
      chainId: 1,
      sendTransaction,
      signTypedData: async (request) => {
        signed.push(request)
        return SIG
      },
    }),
    market: () => null,
    routers: () => (overrides.routers === false ? null : { chainId: 1, borrowRouter: ROUTER, actionRouter: ROUTER, permit2: PERMIT2 }),
    onConfirmed,
    now: () => 42,
    permit2Nonce: () => 5n,
  }
  return { d, sent, signed, sendTransaction, call, onConfirmed }
}

describe("executeLoopReviewed through the borrow router", () => {
  it("simulates and sends exactly the reviewed arguments in one router transaction, then reads the totals", async () => {
    const { d, sent, call, onConfirmed } = deps()
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result).toMatchObject({ status: "success", hash: "0xhash", chainId: 1, feeIncluded: true })
    expect(result.totals?.liquidityChange).toBe(12_345n)
    expect(call).toHaveBeenCalledTimes(2)
    expect(sent).toHaveLength(1)
    const decoded = decodeFunctionData({ abi: avanaBorrowRouterAbi, data: sent[0]!.data })
    expect(decoded.functionName).toBe("loop")
    const [adapter, sentTarget, steps, sentLimits, fee] = decoded.args as readonly [Address, unknown, readonly { legs: unknown[] }[], unknown, bigint]
    expect(adapter).toBe(ADAPTER)
    expect(sentTarget).toEqual(target)
    expect(steps[0]).toMatchObject({ ...step, legs: [] })
    expect(sentLimits).toEqual(limits)
    expect(fee).toBe(0n)
    expect(onConfirmed).toHaveBeenCalledTimes(1)
  })

  it("pulls the fee in the debt token with one Permit2 signature inside the same transaction", async () => {
    const { d, sent, signed } = deps()
    const fee = { action: "deleverage", token: USDC, amount: 1_000_000n, usd: 1 }
    const unwind = loopRouterCall("deleverage", ADAPTER, target, {
      params: {
        repayAmount: 10n,
        liquidity: 5n,
        amount0Min: 1n,
        amount1Min: 1n,
        minSwapOut: 1n,
        sqrtPriceLimitX96: 2n ** 95n,
        maxFinalDebt: 1n,
        minHealthFactor: 10n ** 18n,
        deadline: 2_000,
      },
    }, null)
    const result = await executeLoopReviewed(d, { ...intent, actionType: "deleverage" }, { ...reviewed, call: unwind, fee })
    expect(result.status).toBe("success")
    expect(signed.map((s) => s.primaryType)).toEqual(["PermitBatchTransferFrom"])
    expect(sent).toHaveLength(1)
    const decoded = decodeFunctionData({ abi: avanaBorrowRouterAbi, data: sent[0]!.data })
    expect(decoded.functionName).toBe("deleverage")
    const [, , params, sentFee, pull] = decoded.args as readonly [Address, unknown, { legs: unknown[] }, bigint, { permit2: { permitted: unknown[] } }]
    expect(params.legs).toEqual([])
    expect(sentFee).toBe(1_000_000n)
    expect(pull.permit2.permitted).toEqual([{ token: USDC, amount: 1_000_000n }])
  })

  it("treats a passed deadline as an expired quote and never signs", async () => {
    const { d, sendTransaction, signed } = deps({ latest: 1_990n })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result).toMatchObject({ status: "failed", expired: true, error: "Quote expired" })
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(signed).toEqual([])
  })

  it("treats reviewed arguments that no longer simulate as an expired quote", async () => {
    const { d, sendTransaction } = deps({ callOk: false })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result).toMatchObject({ status: "failed", expired: true })
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("reports a reverted transaction without totals", async () => {
    const { d, onConfirmed } = deps({ status: "reverted" })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result).toMatchObject({ status: "failed", hash: "0xhash", error: "The transaction reverted." })
    expect(result.totals).toBeUndefined()
    expect(onConfirmed).not.toHaveBeenCalled()
  })

  it("refuses another wallet than the intent's, and a router that is no longer the chain's", async () => {
    const { d, sendTransaction } = deps()
    const other = await executeLoopReviewed(d, { ...intent, walletId: "0x00000000000000000000000000000000000000bb" }, reviewed)
    expect(other).toMatchObject({ status: "failed", error: "Connect the selected wallet on this network." })
    const gone = await executeLoopReviewed(deps({ routers: false }).d, intent, reviewed)
    expect(gone).toMatchObject({ status: "failed", expired: true })
    expect(sendTransaction).not.toHaveBeenCalled()
  })
})

describe("loopRouterCall", () => {
  const routing: LoopRouting = {
    routes: [
      { path: [{ intermediateCurrency: USDC, fee: 100, tickSpacing: 1, hooks: "0x0000000000000000000000000000000000000000", hookData: "0x" }], rate: 1 },
      {
        path: [
          { intermediateCurrency: USDC, fee: 100, tickSpacing: 1, hooks: "0x0000000000000000000000000000000000000000", hookData: "0x" },
          { intermediateCurrency: USDT, fee: 8_388_608, tickSpacing: 1, hooks: HOOK, hookData: "0x" },
        ],
        rate: 1,
      },
    ],
    sqrtPriceX96: 2n ** 96n,
    limitBps: 50,
  }

  it("gives a GHO step two legs that spend the loan, with paths, minimums and price limits in each leg's direction", () => {
    const routedStep = {
      borrowAmount: 1_000n,
      swapAmount: 0n,
      minSwapOut: 0n,
      sqrtPriceLimitX96: 0n,
      minLiquidityAdded: 7n,
      legs: [
        { token: 0 as const, amountIn: 600n, estAmountOut: 599n, minAmountOut: 596n },
        { token: 1 as const, amountIn: 400n, estAmountOut: 399n, minAmountOut: 397n },
      ] as [never, never],
    }
    const call = loopRouterCall("loop", ADAPTER, { ...target, reserveId: 3n }, { steps: [routedStep], limits }, routing)
    const [legA, legB] = (call.args[2] as readonly { legs: { amountIn: bigint; minOut: bigint; sqrtPriceLimitX96: bigint; path: unknown[] }[] }[])[0]!.legs
    expect(legA).toMatchObject({ amountIn: 600n, minOut: 596n, path: routing.routes[0].path })
    expect(legB).toMatchObject({ amountIn: 400n, minOut: 397n, path: routing.routes[1].path })
    // Buying token0 raises the Loop pool's price; buying token1 lowers it.
    expect(legA!.sqrtPriceLimitX96).toBeGreaterThan(2n ** 96n)
    expect(legB!.sqrtPriceLimitX96).toBeLessThan(2n ** 96n)
    expect(legA!.amountIn + legB!.amountIn).toBe(routedStep.borrowAmount)
  })

  it("gives a GHO unwind legs that spend all of each token removed, and a leg that does not swap is all zeros", () => {
    const call = loopRouterCall(
      "close",
      ADAPTER,
      target,
      {
        params: {
          repayAmount: 10n,
          liquidity: 5n,
          amount0Min: 1n,
          amount1Min: 0n,
          minSwapOut: 0n,
          sqrtPriceLimitX96: 0n,
          maxFinalDebt: 0n,
          minHealthFactor: 10n ** 18n,
          deadline: 2_000,
          legs: [
            { token: 0, amountIn: 50n, estAmountOut: 49n, minAmountOut: 48n },
            { token: 1, amountIn: 0n, estAmountOut: 0n, minAmountOut: 0n },
          ],
        },
      },
      routing,
    )
    const { legs } = call.args[2] as { legs: { amountIn: bigint; minOut: bigint; sqrtPriceLimitX96: bigint; path: unknown[] }[] }
    expect(legs[0]).toMatchObject({ amountIn: 0n, minOut: 48n, path: routing.routes[0].path })
    // Selling token0 lowers the Loop pool's price.
    expect(legs[0]!.sqrtPriceLimitX96).toBeLessThan(2n ** 96n)
    expect(legs[1]).toEqual({ amountIn: 0n, minOut: 0n, sqrtPriceLimitX96: 0n, path: [] })
  })
})

describe("loop chain helpers", () => {
  it("round-trips position ids", () => {
    expect(parseLoopPositionId(intent.positionId)).toEqual({ chainId: 1, marketId: "7", positionKey: KEY })
    expect(parseLoopPositionId("collateral:1:7")).toBeNull()
  })

  it("parses LoopExecuted totals and ignores unrelated logs", () => {
    expect(parseLoopReceiptTotals([loopExecutedLog()])?.liquidityChange).toBe(12_345n)
    expect(parseLoopReceiptTotals([])).toBeNull()
    // Only the executor's own logs count.
    expect(parseLoopReceiptTotals([loopExecutedLog()], ADAPTER)?.liquidityChange).toBe(12_345n)
    expect(parseLoopReceiptTotals([loopExecutedLog()], "0x00000000000000000000000000000000000000ee")).toBeNull()
  })

  it("reads slot0's sqrt price and signed tick from extsload", async () => {
    const sqrtPriceX96 = 2n ** 96n
    const tick = -5
    const word = (BigInt.asUintN(24, BigInt(tick)) << 160n) | sqrtPriceX96
    const chain = { readContract: vi.fn(async () => `0x${word.toString(16).padStart(64, "0")}`) }
    await expect(readV4Slot0(chain, ADAPTER, KEY)).resolves.toEqual({ sqrtPriceX96, tick })
  })
})

describe("executeLoopReviewed with an NFT still in the wallet (B1q)", () => {
  const NPM = getAddress("0x00000000000000000000000000000000000000e1")
  const VAULT = getAddress("0x00000000000000000000000000000000000000e2")
  const pledge = {
    adapter: ADAPTER,
    lp: { chainId: 1, marketId: "7", integrationId: 1, positionKey: KEY, npm: NPM, tokenId: 42n, lpVault: VAULT, valueUsd6: 1_000_000_000n },
    call: { kind: "pledge" as const, positionKey: KEY, npm: NPM, tokenId: 42n, lpVault: VAULT, feeReserveId: 0n, fee: 0n, feeToken: USDC },
  }

  it("sends the pledge and the loop in one wallet batch, the pledge first", async () => {
    const { d, sendTransaction } = deps()
    const batches: { to: Address; data: Hex }[][] = []
    const queued: { to: Address; data: Hex }[] = []
    const simulateCalls = vi.fn(async () => ({ ok: true as const, data: "0x" as Hex }))
    const base = d.chain(1)!
    const chain: LoopChain = {
      ...base,
      simulateCalls,
      readContract: vi.fn(async ({ functionName }: { functionName: string }) => {
        if (functionName === "targetKind") return 0
        if (functionName === "getApproved") return VAULT
        if (functionName === "isApprovedForAll") return true
        if (functionName === "ownerOf") return WALLET
        throw new Error(`unexpected read ${functionName}`)
      }) as never,
    }
    const wallet = await d.wallet(1)
    const batchDeps: LoopExecutionDeps = {
      ...d,
      chain: () => chain,
      wallet: async () => ({
        ...wallet!,
        batch: {
          queued,
          sendCalls: async (calls: readonly { to: Address; data: Hex }[]) => {
            batches.push([...calls])
            return "batch-1"
          },
          waitForCalls: async () => ({ status: "success" as const, hashes: ["0xhash" as Hex] }),
        } as never,
      }),
    }
    const result = await executeLoopReviewed(batchDeps, intent, { ...reviewed, pledge })
    expect(result.status).toBe("success")
    expect(sendTransaction).not.toHaveBeenCalled()
    expect(batches).toHaveLength(1)
    const names = batches[0]!
      .filter((c) => c.to === ROUTER)
      .map((c) => decodeFunctionData({ abi: avanaBorrowRouterAbi, data: c.data }).functionName)
    expect(names).toEqual(["pledge", "loop"])

    // With a fee on both, the token is approved once for their sum: 4 calls, not 5.
    batches.length = 0
    const approving: LoopExecutionDeps = {
      ...batchDeps,
      chain: () => ({
        ...chain,
        readContract: (async (call: { functionName: string }) => (call.functionName === "allowance" ? 0n : chain.readContract(call as never))) as never,
      }),
    }
    const fee = { action: "loop", token: USDC, amount: 30n, usd: 0 }
    await executeLoopReviewed(approving, intent, { ...reviewed, fee, pledge: { ...pledge, call: { ...pledge.call, fee: 12n } } })
    const approvals = batches[0]!.filter((c) => c.to === USDC)
    expect(approvals).toHaveLength(1)
    expect(BigInt(`0x${approvals[0]!.data.slice(-64)}`)).toBe(42n)
    // The quote check simulated the pledge and the loop together.
    expect(simulateCalls).toHaveBeenCalled()
  })
})
