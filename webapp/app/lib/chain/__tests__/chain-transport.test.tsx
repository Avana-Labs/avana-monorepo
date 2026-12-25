import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createPublicClient, defineChain } from "viem"

/**
 * A visitor's reads go to the keyless public node and cost the app's relay (and the paid node behind it) nothing; the
 * relay serves only what that node refuses or fails, and a node that is down is not asked again for a while.
 */
const RELAY = "https://app.test/api/rpc/ethereum"
const chain = defineChain({ id: 11155111, name: "Ethereum", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [RELAY] } } })
const TOKEN = "0x00000000000000000000000000000000000000aa" as const

type Call = { id: number; method: string }
let sent: string[]
let node: (call: Call) => object | number
beforeEach(() => {
  vi.resetModules()
  sent = []
  node = () => ({ result: "0x7" })
  vi.stubGlobal("fetch", async (url: string | URL, init: { body: string }) => {
    const relay = String(url).startsWith(RELAY)
    const body = JSON.parse(init.body) as Call | Call[]
    const calls = Array.isArray(body) ? body : [body]
    sent.push(`${relay ? "relay" : "node"}:${calls.map((call) => call.method).join("+")}`)
    const answers = calls.map((call) => (relay ? { result: "0x9" } : node(call)))
    const status = answers.find((answer) => typeof answer === "number") as number | undefined
    if (status) return new Response("no", { status })
    const replies = answers.map((answer, index) => ({ jsonrpc: "2.0", id: calls[index]!.id, ...(answer as object) }))
    return new Response(JSON.stringify(Array.isArray(body) ? replies : replies[0]), { headers: { "content-type": "application/json" } })
  })
})
afterEach(() => vi.unstubAllGlobals())

async function client() {
  const { chainTransport } = await import("@/app/lib/chain/public-client")
  return createPublicClient({ chain, transport: chainTransport(chain.id, RELAY) })
}

it("reads a frame's calls from the public node in one request, the relay untouched", async () => {
  const reads = await client()
  expect(await Promise.all([reads.getBlockNumber({ cacheTime: 0 }), reads.getBalance({ address: TOKEN })])).toEqual([7n, 7n])
  expect(sent).toEqual(["node:eth_blockNumber+eth_getBalance"])
})

it("takes a revert as the answer: no second node is asked", async () => {
  node = () => ({ error: { code: 3, message: "execution reverted", data: "0x" } })
  const reads = await client()
  await expect(reads.call({ to: TOKEN, data: "0x12345678" })).rejects.toThrow(/reverted/)
  expect(sent).toEqual(["node:eth_call"])
})

/**
 * COST BUDGET: 10,000 open tabs each refresh their wallet's figures; the relay (a server function per request, with the
 * paid node behind it) is asked 0 times while the public node answers.
 */
it("costs the relay nothing with 10,000 tabs reading", async () => {
  const { chainTransport } = await import("@/app/lib/chain/public-client")
  for (const id of [1, 8453]) {
    await Promise.all(
      Array.from({ length: 10_000 }, (_, tab) => {
        // Each tab is its own page: its own transport, as in its own browser.
        const reads = createPublicClient({ chain: { ...chain, id }, transport: chainTransport(id, RELAY) })
        return reads.request({ method: "eth_call", params: [{ to: TOKEN, data: `0x${tab.toString(16).padStart(8, "0")}` }, "latest"] })
      }),
    )
  }
  expect(sent.filter((entry) => entry.startsWith("relay"))).toHaveLength(0)
  // Every read was answered by the public node (one process batches what separate browsers would send apart).
  expect(sent.flatMap((entry) => entry.slice("node:".length).split("+"))).toHaveLength(20_000)
}, 60_000)

// Sepolia's public node answers null for transactions it does not know, and that null used to be the final answer.
it("asks the relay when the public node answers null for a transaction or a receipt", async () => {
  node = () => ({ result: null })
  const reads = await client()
  const hash = `0x${"1".repeat(64)}` as const
  expect(await reads.request({ method: "eth_getTransactionByHash", params: [hash] })).toBe("0x9")
  expect(await reads.request({ method: "eth_getTransactionReceipt", params: [hash] })).toBe("0x9")
  // A null for anything else is an answer.
  expect(await reads.request({ method: "eth_getBlockByNumber", params: ["0x1", false] })).toBeNull()
  expect(sent).toEqual([
    "node:eth_getTransactionByHash",
    "relay:eth_getTransactionByHash",
    "node:eth_getTransactionReceipt",
    "relay:eth_getTransactionReceipt",
    "node:eth_getBlockByNumber",
  ])
})
