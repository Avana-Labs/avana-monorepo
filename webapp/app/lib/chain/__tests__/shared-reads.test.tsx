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
  onActionMined,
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
})
