import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createPublicClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionResult,
  erc20Abi,
  http,
  multicall3Abi,
  type Hex,
} from "viem"
import { mainnet } from "viem/chains"
import { READ_MULTICALL_BATCH, readTransport, withMulticall } from "@/app/lib/chain/public-client"

const URL = "https://relay.test/api/rpc/ethereum"
const ONE = encodeAbiParameters([{ type: "uint256" }], [1n])

type Call = { id: number; method: string; params: [{ data?: Hex }] }

/** A node behind the relay: answers every read, and counts the POSTs and the JSON-RPC calls inside them. */
function fakeRelay() {
  const seen = { posts: 0, calls: 0 }
  const answer = (call: Call) => {
    seen.calls += 1
    if (call.method !== "eth_call") return { jsonrpc: "2.0", id: call.id, result: "0x1" }
    const data = call.params[0].data ?? "0x"
    if (!data.startsWith("0x82ad56cb")) return { jsonrpc: "2.0", id: call.id, result: ONE }
    const [calls] = decodeFunctionData({ abi: multicall3Abi, data }).args as [readonly unknown[]]
    const result = encodeFunctionResult({
      abi: multicall3Abi,
      functionName: "aggregate3",
      result: calls.map(() => ({ success: true, returnData: ONE })),
    })
    return { jsonrpc: "2.0", id: call.id, result }
  }
  vi.stubGlobal("fetch", async (_url: string, init: { body: string }) => {
    seen.posts += 1
    const body = JSON.parse(init.body) as Call | Call[]
    return new Response(JSON.stringify(Array.isArray(body) ? body.map(answer) : answer(body)), {
      headers: { "content-type": "application/json" },
    })
  })
  return seen
}

/**
 * A page's wallet reads as the hooks start them: 30 token balances from three hooks a few milliseconds apart, then the
 * ETH balance, the block number and the gas price (33 reads, the count measured on a Portfolio load on 17 Dec).
 */
async function pageReads(client: ReturnType<typeof createPublicClient>) {
  const token = (index: number) => `0x${(index + 1).toString(16).padStart(40, "0")}` as const
  const wallet = "0x00000000000000000000000000000000000000aa" as const
  const reads: Promise<unknown>[] = []
  for (let hook = 0; hook < 3; hook += 1) {
    for (let index = 0; index < 10; index += 1) {
      reads.push(client.readContract({ address: token(hook * 10 + index), abi: erc20Abi, functionName: "balanceOf", args: [wallet] }))
    }
    await new Promise((resolve) => setTimeout(resolve, 3))
  }
  reads.push(client.getBalance({ address: wallet }), client.getBlockNumber({ cacheTime: 0 }), client.getGasPrice())
  await Promise.all(reads)
}

// SPEED (Josue, 17 Dec): 33 /api/rpc POSTs on one Portfolio load (178 on another), p50 130 ms each, never batched.
describe("a page's wallet reads share one request", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("before: a client without batching sends one POST per read", async () => {
    const seen = fakeRelay()
    await pageReads(createPublicClient({ chain: mainnet, transport: http(URL) }))
    expect(seen).toEqual({ posts: 33, calls: 33 })
  })

  it("after: the app's read clients send the same 33 reads as a handful of POSTs", async () => {
    const seen = fakeRelay()
    await pageReads(
      createPublicClient({ chain: withMulticall(mainnet), transport: readTransport(URL), batch: { multicall: READ_MULTICALL_BATCH } }),
    )
    // Locally: the ETH balance, the block number and the gas price share the first POST; the 30 balances follow one
    // window later as a single Multicall3 eth_call (2 POSTs, 4 calls). The split depends on timing (CI measured 1 POST,
    // a busy machine more), but each hook's ten reads always share one Multicall3 call and the other three share one
    // POST, so the worst case is 4 POSTs holding 6 calls, against 33 unbatched.
    expect(seen.posts).toBeGreaterThanOrEqual(1)
    expect(seen.posts).toBeLessThanOrEqual(4)
    expect(seen.calls).toBeLessThanOrEqual(6)
  })
})
