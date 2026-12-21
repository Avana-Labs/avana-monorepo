import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/web3/server-rpc", () => ({
  serverRpcUrls: () => ["https://free.test/", "https://node.test/key"],
  serverFreeRpcUrls: () => ["https://free.test/"],
}))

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
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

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

  // Loop checks a pledge and its loop together with eth_simulateV1 (one wallet confirmation). The relay refused it,
  // so the Loop page fell back to "Pledge first" (17 Dec Sepolia run).
  it("relays eth_simulateV1, and asks the next node when the first does not know the method", async () => {
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) =>
      url.startsWith("https://free.test")
        ? new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "the method eth_simulateV1 does not exist/is not available" } }))
        : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [{ calls: [{ status: "0x1", returnData: "0x" }] }] })),
    )
    const res = await POST(call({ jsonrpc: "2.0", id: 9, method: "eth_simulateV1", params: [{ blockStateCalls: [{ calls: [] }] }, "latest"] }), ctx)
    expect(await res.json()).toMatchObject({ id: 9, result: [{ calls: [{ status: "0x1" }] }] })
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/", "https://node.test/key"])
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

  it("passes over a failing node for 30 s, then asks it again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) =>
      url.startsWith("https://free.test") ? new Response("", { status: 503 }) : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" })),
    )
    await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x1" }, "latest"] }), ctx)
    await POST(call({ jsonrpc: "2.0", id: 2, method: "eth_call", params: [{ to: "0x2" }, "latest"] }), ctx)
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/", "https://node.test/key", "https://node.test/key"])
    vi.setSystemTime(Date.now() + 31_000)
    await POST(call({ jsonrpc: "2.0", id: 3, method: "eth_call", params: [{ to: "0x3" }, "latest"] }), ctx)
    expect(String(upstream.mock.calls[3][0])).toBe("https://free.test/")
  })

  it("shares a failed answer for 2 s instead of re-asking per visitor", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { POST } = await import("../route")
    upstream.mockImplementation(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 3, message: "execution reverted" } })))
    const body = { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x1" }, "latest"] }
    for (let i = 0; i < 5; i++) expect(await (await POST(call(body, `10.1.0.${i}`), ctx)).json()).toMatchObject({ error: { code: 3 } })
    expect(upstream).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 2_500)
    await POST(call(body), ctx)
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  // S7-107: the page reads at the block that mined an action, and a load-balanced node may not have it for a moment.
  it("asks the next node for a block the first does not have yet, without setting the first aside", async () => {
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) =>
      url.startsWith("https://free.test")
        ? new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "header not found" } }))
        : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" })),
    )
    const at = (id: number) => ({ jsonrpc: "2.0", id, method: "eth_call", params: [{ to: `0x${id}` }, "0x64"] })
    expect(await (await POST(call(at(1)), ctx)).json()).toMatchObject({ result: "0x1" })
    await POST(call(at(2)), ctx)
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/", "https://node.test/key", "https://free.test/", "https://node.test/key"])
  })

  it("does not share the refusal of a block no node has yet", async () => {
    const { POST } = await import("../route")
    upstream.mockImplementation(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "header not found" } })))
    const body = { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x1" }, "0x64"] }
    expect(await (await POST(call(body), ctx)).json()).toMatchObject({ error: { code: -32000 } })
    upstream.mockImplementation(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" })))
    expect(await (await POST(call(body), ctx)).json()).toMatchObject({ result: "0x1" })
  })

  it("shares a read at a numbered block for a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    const { POST } = await import("../route")
    const body = { jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x1" }, "0x64"] }
    await POST(call(body), ctx)
    vi.setSystemTime(Date.now() + 50_000)
    await POST(call(body), ctx)
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it("refuses an oversized batch without spending the visitor's minute", async () => {
    const { POST } = await import("../route")
    const big = Array.from({ length: 51 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "eth_chainId" }))
    for (let i = 0; i < 20; i++) expect((await POST(call(big, "8.8.8.8"), ctx)).status).toBe(413)
    expect((await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_chainId" }, "8.8.8.8"), ctx)).status).toBe(200)
  })

  it("never shares the pending nonce", async () => {
    const { POST } = await import("../route")
    const body = { jsonrpc: "2.0", id: 1, method: "eth_getTransactionCount", params: ["0xabc", "pending"] }
    await POST(call(body), ctx)
    await POST(call(body), ctx)
    expect(upstream).toHaveBeenCalledTimes(2)
  })

  it("uses only the free node when the paid one is switched off", async () => {
    vi.stubEnv("RPC_PAID_DISABLED", "1")
    const { POST } = await import("../route")
    upstream.mockImplementation(async () => new Response("", { status: 429 }))
    await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_gasPrice" }), ctx)
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/"])
  })

  it("stops calling the paid node once the minute's budget is spent", async () => {
    vi.stubEnv("RPC_PAID_CALLS_PER_MINUTE", "1")
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) =>
      url.startsWith("https://free.test") ? new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32601, message: "method not found" } })) : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" })),
    )
    await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x1" }, "latest"] }), ctx)
    await POST(call({ jsonrpc: "2.0", id: 2, method: "eth_call", params: [{ to: "0x2" }, "latest"] }), ctx)
    expect(upstream.mock.calls.filter((c) => String(c[0]).startsWith("https://node.test"))).toHaveLength(1)
  })
})
