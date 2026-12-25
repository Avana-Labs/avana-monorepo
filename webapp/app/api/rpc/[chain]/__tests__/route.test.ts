import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/app/lib/web3/server-rpc", () => ({
  serverRpcUrls: () => ["https://free.test/", "https://node.test/key"],
  serverFreeRpcUrls: () => ["https://free.test/"],
  serverRpcUrl: (chain: string) => (chain === "ethereum" ? "https://node.test/key" : undefined),
}))

const call = (body: unknown, ip = "1.1.1.1") =>
  new Request("https://app.test/api/rpc/ethereum", { method: "POST", headers: { "x-forwarded-for": ip, origin: "https://app.test", host: "app.test" }, body: JSON.stringify(body) })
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

  it("serves the app's own pages only, and no chain the build has no node for", async () => {
    const { POST } = await import("../route")
    const from = (headers: Record<string, string>) =>
      new Request("https://app.test/api/rpc/ethereum", { method: "POST", headers: { host: "app.test", ...headers }, body: "{}" })
    expect((await POST(from({}), ctx)).status).toBe(403)
    expect((await POST(from({ origin: "https://evil.example" }), ctx)).status).toBe(403)
    expect((await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_chainId" }), { params: Promise.resolve({ chain: "base" }) })).status).toBe(404)
    expect(upstream).not.toHaveBeenCalled()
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
  // so the Loop page fell back to "Pledge first".
  it("relays eth_simulateV1, and asks the next node when the first does not know the method", async () => {
    vi.stubEnv("RPC_PAID_USER_READS", "1")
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

  it("answers every call from one network address, however many people share it", async () => {
    const { POST } = await import("../route")
    const batch = Array.from({ length: 50 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "eth_call", params: [{ to: "0x1", data: `0x${i}` }, "latest"] }))
    const statuses: number[] = []
    for (let i = 0; i < 40; i++) statuses.push((await POST(call(batch, "9.9.9.9"), ctx)).status)
    expect(statuses.every((status) => status === 200)).toBe(true)
  })

  it("passes over a failing node for 30 s, then asks it again", async () => {
    vi.stubEnv("RPC_PAID_USER_READS", "1")
    vi.useFakeTimers({ toFake: ["Date"] })
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) =>
      url.startsWith("https://free.test") ? new Response("", { status: 503 }) : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x1" })),
    )
    await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }), ctx)
    await POST(call({ jsonrpc: "2.0", id: 2, method: "eth_gasPrice", params: [] }), ctx)
    expect(upstream.mock.calls.map((c) => String(c[0]))).toEqual(["https://free.test/", "https://node.test/key", "https://node.test/key"])
    vi.setSystemTime(Date.now() + 31_000)
    await POST(call({ jsonrpc: "2.0", id: 3, method: "eth_chainId", params: [] }), ctx)
    expect(String(upstream.mock.calls[3][0])).toBe("https://free.test/")
  })

  it("keeps asking a node one visitor's heavy call ran out of time on; a second visitor's sets it aside", async () => {
    vi.stubEnv("RPC_PAID_USER_READS", "1")
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string, init: { body: string }) => {
      if (url.startsWith("https://free.test") && init.body.includes("eth_call")) throw new DOMException("took too long", "TimeoutError")
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }))
    })
    const freeAsked = () => upstream.mock.calls.filter((c) => String(c[0]).startsWith("https://free.test")).length
    const heavy = (n: number, ip: string) => POST(call({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ data: `0x0${n}` }, "latest"] }, ip), ctx)
    for (let n = 0; n < 5; n++) await heavy(n, "6.6.6.6")
    expect(freeAsked()).toBe(5)
    await heavy(6, "7.7.7.7")
    expect(freeAsked()).toBe(6)
    await heavy(7, "8.8.8.8")
    expect(freeAsked()).toBe(6)
  })

  it.each([
    ["breaks the node's answer", () => new Response("not json")],
    ["never finishes its answer", () => ({ status: 200, json: () => Promise.reject(new DOMException("took too long", "TimeoutError")) }) as unknown as Response],
    ["cuts the connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["is refused", () => new Response("{}", { status: 403 })],
    ["makes the node fail", () => new Response("", { status: 503 })],
    ["puts its own words in an error", () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32602, message: "invalid argument: rate limit" } }))],
  ])("one visitor whose call %s sets no node aside; a second one's does", async (_what, answer) => {
    vi.stubEnv("RPC_PAID_USER_READS", "1")
    const { POST } = await import("../route")
    upstream.mockImplementation(async (url: string) => (url.startsWith("https://free.test") ? answer() : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }))))
    const freeAsked = () => upstream.mock.calls.filter((c) => String(c[0]).startsWith("https://free.test")).length
    const methods = ["eth_call", "eth_getBalance", "eth_feeHistory", "eth_getStorageAt"]
    const crafted = (n: number, ip: string) => POST(call({ jsonrpc: "2.0", id: 1, method: methods[n % 4], params: [`0x0${n}`, "latest"] }, ip), ctx)
    for (let n = 0; n < 5; n++) await crafted(n, "6.6.6.6")
    expect(freeAsked()).toBe(5)
    await crafted(6, "7.7.7.7")
    await crafted(7, "8.8.8.8")
    expect(freeAsked()).toBe(6)
  })

  it("asks a node cooling down again once the paid node has spent its minute", async () => {
    vi.stubEnv("RPC_PAID_CALLS_PER_MINUTE", "1")
    const { POST } = await import("../route")
    let down = true
    upstream.mockImplementation(async (url: string) => (down && url.startsWith("https://free.test") ? new Response("", { status: 503 }) : new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }))))
    await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }), ctx)
    down = false
    const res = await POST(call({ jsonrpc: "2.0", id: 2, method: "eth_gasPrice", params: [] }), ctx)
    expect(await res.json()).toMatchObject({ id: 2, result: "0x10" })
    expect(String(upstream.mock.calls.at(-1)![0])).toBe("https://free.test/")
  })

  it("answers a call that fails on the chain, whatever its words, and never sets the node aside for it", async () => {
    const { POST } = await import("../route")
    for (const error of [
      { code: 3, message: "execution reverted: rate limit exceeded" },
      { code: -32000, message: "execution reverted: too many requests, capacity exceeded" },
      { code: -32000, message: "gas required exceeds allowance (30000000)" },
    ]) {
      upstream.mockImplementation(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error })))
      const res = await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to: "0x1", data: error.message }, "latest"] }), ctx)
      expect(await res.json()).toMatchObject({ error })
    }
    upstream.mockImplementation(async () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" })))
    await POST(call({ jsonrpc: "2.0", id: 2, method: "eth_gasPrice", params: [] }), ctx)
    expect([...new Set(upstream.mock.calls.map((c) => String(c[0])))]).toEqual(["https://free.test/"])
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
    vi.stubEnv("RPC_PAID_USER_READS", "1")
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
    vi.stubEnv("RPC_PAID_USER_READS", "1")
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

/**
 * COST BUDGET. The paid node's bill must not grow with the number of people using the app: with every free node down
 * (the worst case for the relay), 10,000 visitors reading their own positions cost the paid node nothing, and what
 * they all read alike costs it one call per answer shared.
 */
describe("the paid node's bill with 10,000 visitors and the free node down", () => {
  const VISITORS = 10_000
  let paidCalls: string[]
  beforeEach(() => {
    vi.resetModules()
    paidCalls = []
    vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
      if (String(url).startsWith("https://free.test")) return new Response("", { status: 503 })
      paidCalls.push((JSON.parse(init.body) as { method: string }).method)
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x10" }))
    })
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })
  const wallet = (i: number) => `0x${i.toString(16).padStart(40, "0")}`
  /** One visitor's refresh: the head, the fee, then its own positions, balance, simulation and nonce. */
  const refresh = (i: number) => [
    { jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] },
    { jsonrpc: "2.0", id: 2, method: "eth_gasPrice", params: [] },
    { jsonrpc: "2.0", id: 3, method: "eth_call", params: [{ to: "0xcA11bde05977b3631167028862bE2a173976CA11", data: `0x82ad56cb${wallet(i).slice(2)}` }, "0x64"] },
    { jsonrpc: "2.0", id: 4, method: "eth_getBalance", params: [wallet(i), "0x64"] },
    { jsonrpc: "2.0", id: 5, method: "eth_simulateV1", params: [{ blockStateCalls: [{ calls: [{ from: wallet(i) }] }] }, "latest"] },
    { jsonrpc: "2.0", id: 6, method: "eth_getTransactionCount", params: [wallet(i), "latest"] },
  ]

  it("is 2 calls in one sharing window, none of them about a wallet", async () => {
    // The clock stands still: the 10,000 refreshes land within the 4 s a head answer is shared.
    vi.useFakeTimers({ toFake: ["Date"] })
    const { POST } = await import("../route")
    for (let i = 0; i < VISITORS; i++) {
      const res = await POST(call(refresh(i), `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`), ctx)
      const answers = (await res.json()) as { id: number; result?: string; error?: unknown }[]
      // What everyone reads alike is answered; a wallet's own reads fail until a free node is back, and the page retries.
      expect(answers.filter((a) => a.result !== undefined).map((a) => a.id)).toEqual([1, 2])
    }
    expect(paidCalls.sort()).toEqual(["eth_blockNumber", "eth_gasPrice"])
    // The budget: the paid node is asked at most once per shared answer per window, whatever the number of visitors.
    // That is 2 answers every 4 s, 30 calls a minute per server instance, with 10 visitors or 10,000.
    expect(paidCalls.length).toBeLessThanOrEqual(2)
  }, 60_000)

  it("answers a wallet's one-off history read (its LP NFTs from block 0) from the paid node, within the minute's budget", async () => {
    vi.stubEnv("RPC_PAID_CALLS_PER_MINUTE", "25")
    const { POST } = await import("../route")
    for (let i = 0; i < 200; i++) {
      await POST(call({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{ address: "0x1", topics: ["0xddf2", null, wallet(i)], fromBlock: "0x0" }] }, `10.9.0.${i}`), ctx)
    }
    expect(paidCalls).toHaveLength(25)
  })

  it("lets the paid node answer wallet reads only with the outage switch on", async () => {
    vi.stubEnv("RPC_PAID_USER_READS", "1")
    const { POST } = await import("../route")
    const answers = (await (await POST(call(refresh(1)), ctx)).json()) as { result?: string }[]
    expect(answers.every((a) => a.result !== undefined)).toBe(true)
    expect(paidCalls).toHaveLength(6)
  })
})

it("one visitor cannot spend the paid node's whole minute", async () => {
  vi.resetModules()
  const paid = vi.fn()
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.startsWith("https://free.test")) return new Response("busy", { status: 429 })
    paid()
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: [] }))
  })
  const { POST } = await import("../route")
  const history = (n: number, ip: string) =>
    POST(call({ jsonrpc: "2.0", id: 1, method: "eth_getLogs", params: [{ fromBlock: "0x0", toBlock: `0x${(n + 1).toString(16)}` }] }, ip), ctx)
  for (let n = 0; n < 100; n++) await history(n, "6.6.6.6")
  const taken = paid.mock.calls.length
  expect(taken).toBeLessThanOrEqual(60)
  await history(500, "7.7.7.7")
  expect(paid.mock.calls.length).toBe(taken + 1)
  vi.unstubAllGlobals()
})
