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

it("asks the relay for what the node does not have, and the node again next time", async () => {
  node = ({ method }) => (method === "eth_getLogs" ? { error: { code: 4444, message: "pruned history unavailable" } } : { result: "0x7" })
  const reads = await client()
  await reads.request({ method: "eth_getLogs", params: [{}] })
  await reads.getBalance({ address: TOKEN })
  expect(sent).toEqual(["node:eth_getLogs", "relay:eth_getLogs", "node:eth_getBalance"])
})

it("leaves a node that is down or over its limit alone for a while", async () => {
  node = () => 429
  const reads = await client()
  expect(await reads.getBalance({ address: TOKEN })).toBe(9n)
  expect(await reads.getBalance({ address: TOKEN })).toBe(9n)
  expect(sent).toEqual(["node:eth_getBalance", "relay:eth_getBalance", "relay:eth_getBalance"])
})

it("takes a revert as the answer: no second node is asked", async () => {
  node = () => ({ error: { code: 3, message: "execution reverted", data: "0x" } })
  const reads = await client()
  await expect(reads.call({ to: TOKEN, data: "0x12345678" })).rejects.toThrow(/reverted/)
  expect(sent).toEqual(["node:eth_call"])
})

it("reads a chain without a public node through the relay alone", async () => {
  const { chainTransport } = await import("@/app/lib/chain/public-client")
  const mainnet = createPublicClient({ chain: { ...chain, id: 1 }, transport: chainTransport(1, RELAY) })
  await mainnet.getBalance({ address: TOKEN })
  expect(sent).toEqual(["relay:eth_getBalance"])
})
