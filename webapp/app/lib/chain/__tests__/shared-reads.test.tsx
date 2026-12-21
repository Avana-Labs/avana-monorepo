import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { parseAbi, type Address } from "viem"

const node = vi.hoisted(() => ({ head: 100n, blocks: [] as unknown[], reads: [] as string[], fail: null as Error | null }))
vi.mock("@/app/lib/chain/public-client", () => ({
  chainPublicClient: () => ({
    getBlockNumber: async () => {
      node.reads.push("eth_blockNumber")
      return node.head
    },
    readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => {
      node.reads.push(functionName)
      node.blocks.push(blockNumber)
      if (node.fail) throw node.fail
      return blockNumber
    },
    getBalance: async () => {
      node.reads.push("eth_getBalance")
      return 1n
    },
    getLogs: async () => {
      node.reads.push("eth_getLogs")
      return []
    },
  }),
}))

import {
  createRetry,
  onActionMined,
  onReadsDue,
  readFromBlock,
  REFRESH_MS,
  resetSharedReads,
  sharedReader,
  startFreshReads,
} from "@/app/lib/chain/shared-reads"
import { reportChainProgress, resetChainProgress } from "@/app/lib/routers/wallet-steps"

const TOKEN = "0x00000000000000000000000000000000000000AA" as Address
const abi = parseAbi(["function balanceOf(address) view returns (uint256)", "function decimals() view returns (uint8)"])
const balance = (owner: string) => sharedReader(1)!.readContract({ address: TOKEN, abi, functionName: "balanceOf", args: [owner] })

let visibility: "visible" | "hidden"
const show = (state: "visible" | "hidden") => {
  visibility = state
  document.dispatchEvent(new Event("visibilitychange"))
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = "visible"
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility)
  Object.assign(node, { head: 100n, blocks: [], reads: [], fail: null })
  resetSharedReads()
  resetChainProgress()
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("one read per block, whoever asks", () => {
  it("asks the node once for the same call, address case aside, and answers everyone at one block", async () => {
    const lower = sharedReader(1)!.readContract({ address: TOKEN.toLowerCase() as Address, abi, functionName: "balanceOf", args: ["0xA"] })
    expect(await Promise.all([balance("0xa"), balance("0xA"), lower])).toEqual([100n, 100n, 100n])
    expect(node.reads).toEqual(["eth_blockNumber", "balanceOf"])
    await balance("0xb")
    expect(node.reads).toEqual(["eth_blockNumber", "balanceOf", "balanceOf"])
  })

  it("does not keep a failed read as an answer", async () => {
    node.fail = new Error("rate limited")
    await expect(balance("0xa")).rejects.toThrow("rate limited")
    node.fail = null
    expect(await balance("0xa")).toBe(100n)
  })

  it("waits for a node that does not have the block yet", async () => {
    node.fail = new Error("header not found")
    const answer = balance("0xa")
    await vi.advanceTimersByTimeAsync(100)
    node.fail = null
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await answer).toBe(100n)
  })

  it("reads what never changes once a visit", async () => {
    const decimals = () => sharedReader(1)!.readContract({ address: TOKEN, abi, functionName: "decimals" })
    await decimals()
    startFreshReads()
    await decimals()
    expect(node.reads.filter((read) => read === "decimals")).toHaveLength(1)
  })
})

describe("after an action", () => {
  it("reads once, at the block that mined it, however many steps and sessions report it", async () => {
    await balance("0xa")
    node.reads.length = 0
    const read = vi.fn(() => void balance("0xa"))
    const off = onActionMined(read)
    reportChainProgress({ sentAt: Date.now() })
    reportChainProgress({ hash: "0x1", chainId: 1 })
    expect(read).not.toHaveBeenCalled()
    reportChainProgress({ hash: "0x1", chainId: 1, block: 105n })
    reportChainProgress({ hash: "0x1", chainId: 1, block: 105n })
    startFreshReads()
    startFreshReads()
    expect(await balance("0xa")).toBe(105n)
    expect(read).toHaveBeenCalledTimes(1)
    // The block is known, so not even its number is asked for.
    expect(node.reads).toEqual(["balanceOf"])
    off()
  })

  it("never goes back to an older block when a node trails", async () => {
    readFromBlock(1, 105n)
    await balance("0xa")
    node.head = 103n
    vi.setSystemTime(Date.now() + REFRESH_MS + 1)
    expect(await balance("0xa")).toBe(105n)
  })

  it("reads once more a block later when the block is not known", async () => {
    const read = vi.fn()
    const off = onReadsDue(read)
    await balance("0xa")
    startFreshReads()
    await vi.advanceTimersByTimeAsync(12_000)
    expect(read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(read).toHaveBeenCalledTimes(1)
    off()
  })
})

describe("the page's clock", () => {
  it("runs every minute in use, never when idle or hidden, and at once on the way back", async () => {
    const read = vi.fn()
    const off = onReadsDue(read)
    const touch = () => window.dispatchEvent(new Event("pointermove"))
    for (let step = 0; step < 14; step++) {
      await vi.advanceTimersByTimeAsync(5_000)
      touch()
    }
    expect(read).toHaveBeenCalledTimes(1)
    // Nobody touches the page for an hour: past the minute of that last touch nothing is read, then a touch reads at once.
    await vi.advanceTimersByTimeAsync(60_000)
    read.mockClear()
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(read).not.toHaveBeenCalled()
    touch()
    touch()
    expect(read).toHaveBeenCalledTimes(1)
    show("hidden")
    await vi.advanceTimersByTimeAsync(3_600_000)
    expect(read).toHaveBeenCalledTimes(1)
    show("visible")
    expect(read).toHaveBeenCalledTimes(2)
    off()
  })
})

it("retries a failed read further and further apart, then leaves it to the clock", async () => {
  const at: number[] = []
  const started = Date.now()
  const retry = createRetry(() => {
    at.push(Date.now() - started)
    retry.failed()
  })
  retry.failed()
  await vi.advanceTimersByTimeAsync(3_600_000)
  expect(at).toEqual([4_000, 14_000, 44_000, 74_000, 104_000, 134_000])
})
