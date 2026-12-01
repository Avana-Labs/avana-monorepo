import { describe, expect, it, vi } from "vitest"
import { encodeAbiParameters, encodeEventTopics, type Hex, type Log } from "viem"
import { LOOP_EXECUTOR_ABI } from "@/app/lib/loop-system/abi"
import {
  executeLoopReviewed,
  loopPositionId,
  parseLoopPositionId,
  parseLoopReceiptTotals,
  readV4Slot0,
  type LoopChain,
  type LoopExecutionDeps,
} from "@/app/lib/loop-system/chain"
import type { LoopIntent, LoopReviewedCall } from "@/app/lib/loop-system/contracts"

const WALLET = "0x00000000000000000000000000000000000000aa"
const ADAPTER = "0x00000000000000000000000000000000000000ad"
const KEY = `0x${"0".repeat(62)}2a` as Hex

const intent: LoopIntent = {
  id: "loop-1",
  actionType: "loop",
  walletId: WALLET,
  marketSlug: "v4-usdc-usdt",
  positionId: loopPositionId(1, "7", KEY),
  targetLeverage: 2,
  requestedAt: 0,
}
const reviewed: LoopReviewedCall = { chainId: 1, to: ADAPTER, data: "0xdeadbeef", deadline: 2_000, fee: null }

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
      },
    ],
  )
  return { address: ADAPTER, topics: topics as Log["topics"], data } as unknown as Log
}

function deps(overrides: { latest?: bigint; callOk?: boolean; status?: "success" | "reverted" } = {}) {
  const sendTransaction = vi.fn(async () => "0xhash" as Hex)
  const call = vi.fn(async () =>
    overrides.callOk === false
      ? { ok: false as const, error: new Error("revert") }
      : { ok: true as const, data: "0x" as Hex },
  )
  const chain: LoopChain = {
    readContract: vi.fn(),
    latestBlockTimestamp: async () => overrides.latest ?? 1_000n,
    call,
    waitForReceipt: async () => ({ status: overrides.status ?? "success", logs: [loopExecutedLog()] }),
  }
  const onConfirmed = vi.fn()
  const d: LoopExecutionDeps = {
    refs: () => null,
    chain: () => chain,
    wallet: async () => ({ account: WALLET, sendTransaction }),
    market: () => null,
    onConfirmed,
    now: () => 42,
  }
  return { d, sendTransaction, call, onConfirmed }
}

describe("executeLoopReviewed", () => {
  it("simulates and sends exactly the reviewed call, then reads the totals from the receipt", async () => {
    const { d, sendTransaction, call, onConfirmed } = deps()
    const result = await executeLoopReviewed(d, intent, reviewed)

    expect(call).toHaveBeenCalledWith({ account: WALLET, to: ADAPTER, data: "0xdeadbeef" })
    expect(sendTransaction).toHaveBeenCalledTimes(1)
    expect(sendTransaction).toHaveBeenCalledWith({ to: ADAPTER, data: "0xdeadbeef" })
    expect(result.status).toBe("success")
    expect(result.hash).toBe("0xhash")
    expect(result.totals).toEqual({
      liquidityChange: 12_345n,
      finalDebt: 99n,
      healthFactor: 1_500_000_000_000_000_000n,
    })
    expect(onConfirmed).toHaveBeenCalled()
  })

  it("treats a passed deadline as an expired quote and never signs", async () => {
    const { d, sendTransaction } = deps({ latest: 1_990n })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result).toMatchObject({ status: "failed", expired: true, error: "Quote expired" })
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("treats a reviewed call that no longer simulates as an expired quote", async () => {
    const { d, sendTransaction } = deps({ callOk: false })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result.expired).toBe(true)
    expect(sendTransaction).not.toHaveBeenCalled()
  })

  it("reports a reverted transaction without totals", async () => {
    const { d, onConfirmed } = deps({ status: "reverted" })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result).toMatchObject({ status: "failed", hash: "0xhash", error: "The transaction reverted." })
    expect(result.expired).toBeUndefined()
    expect(onConfirmed).not.toHaveBeenCalled()
  })

  it("refuses another wallet than the intent's", async () => {
    const { d, sendTransaction } = deps()
    d.wallet = async () => ({ account: "0x00000000000000000000000000000000000000bb", sendTransaction })
    const result = await executeLoopReviewed(d, intent, reviewed)
    expect(result.error).toBe("Connect the selected wallet on this network.")
    expect(sendTransaction).not.toHaveBeenCalled()
  })
})

describe("executeLoopReviewed fee leg", () => {
  it("sends the reviewed call and its fee transfer in one atomic batch, as borrow does", async () => {
    const { d, sendTransaction } = deps()
    const sendCalls = vi.fn(async () => ({ id: "batch-1" }))
    const waitForCalls = vi.fn(async () => ({ status: "success" as const, hash: "0xbatch" as Hex }))
    d.wallet = async () => ({
      account: WALLET,
      sendTransaction,
      supportsAtomicBatch: async () => true,
      sendCalls,
      waitForCalls,
    })
    d.refs = () => ({
      wallet: WALLET,
      lenses: [],
      accounts: [],
      debtReserves: [],
      feeRecipients: [{ chainId: 1, recipient: "0x00000000000000000000000000000000000000fe" }],
    })
    const chain = d.chain(1)!
    chain.batch = () => ({ simulate: async (_account, calls) => calls.map(() => true), callSucceeds: async () => true })
    const fee = {
      action: "deleverage",
      token: "0x00000000000000000000000000000000000000c1" as const,
      amount: 1_000n,
      usd: 0.001,
    }
    const result = await executeLoopReviewed(d, { ...intent, actionType: "deleverage" }, { ...reviewed, fee })

    expect(sendTransaction).not.toHaveBeenCalled()
    const calls = (sendCalls.mock.calls[0] as unknown as [readonly { to: string; data?: string }[]])[0]
    // Deleverage pays its fee: the transfer goes first, then exactly the reviewed call.
    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual({ to: ADAPTER, data: "0xdeadbeef" })
    expect(calls[0]!.to).toBe(fee.token)
    expect(result).toMatchObject({ status: "success", hash: "0xbatch", feeIncluded: true })
  })

  it("sends the call alone without a fee rule for the action", async () => {
    const { d, sendTransaction } = deps()
    const fee = {
      action: "not-a-fee-action",
      token: "0x00000000000000000000000000000000000000c1" as const,
      amount: 1_000n,
      usd: 0,
    }
    const result = await executeLoopReviewed(d, intent, { ...reviewed, fee })
    expect(sendTransaction).toHaveBeenCalledWith({ to: ADAPTER, data: "0xdeadbeef" })
    expect(result.feeIncluded).toBe(false)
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
