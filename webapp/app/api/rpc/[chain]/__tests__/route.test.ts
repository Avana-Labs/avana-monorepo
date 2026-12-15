import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/web3/server-rpc", () => ({ serverRpcUrls: () => ["https://free.test/", "https://node.test/key"] }))

const call = (body: unknown, ip = "1.1.1.1") =>
  new Request("https://app.test/api/rpc/ethereum", { method: "POST", headers: { "x-forwarded-for": ip }, body: JSON.stringify(body) })
const ctx = { params: Promise.resolve({ chain: "ethereum" }) }

describe("browser RPC relay", () => {
  let upstream: ReturnType<typeof vi.fn>
  beforeEach(() => {
    vi.resetModules()
    upstream = vi.fn(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" })))
    vi.stubGlobal("fetch", upstream)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("serves many visitors' identical reads from one upstream call", async () => {
    const { POST } = await import("../route")
    for (let i = 0; i < 50; i++) {
      const res = await POST(call({ jsonrpc: "2.0", id: i, method: "eth_blockNumber", params: [] }, `10.0.0.${i}`), ctx)
      expect(await res.json()).toMatchObject({ id: i, result: "0x10" })
    }
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it("asks the free node first and the paid one only when the free one is rate limited", async () => {
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) =>
      url.startsWith("https://free.test")
        ? new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "rate limit exceeded" } }), { status: 429 })
        : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x99" })),
    )
    const res = await POST(call({ jsonrpc: "2.0", id: 5, method: "eth_gasPrice", params: [] }), ctx)
    expect(await res.json()).toMatchObject({ id: 5, result: "0x99" })
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/", "https://node.test/key"])
  })

  it("serves from the free node alone when it answers", async () => {
    const { POST } = await import("../route")
    await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }), ctx)
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/"])
  })

  it("refuses sends and never shows the node URL", async () => {
    const { POST } = await import("../route")
    const res = await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: ["0x"] }), ctx)
    const text = await res.text()
    expect(text).toContain("Method not available")
    expect(text).not.toContain("node.test")
    expect(upstream).not.toHaveBeenCalled()
  })

  it("limits one visitor's calls a minute", async () => {
    const { POST } = await import("../route")
    const batch = Array.from({ length: 50 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "eth_call", params: [{ to: "0x1", data: `0x${i}` }, "latest"] }))
    let last = 200
    for (let i = 0; i < 13; i++) last = (await POST(call(batch, "9.9.9.9"), ctx)).status
    expect(last).toBe(429)
  })
})
