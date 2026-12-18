import { NextResponse } from "next/server"
import { serverRpcUrls } from "@/app/lib/web3/server-rpc"

/**
 * The browser's RPC: forwards read calls to the chain's node, so the node's key stays on the server and never ships in
 * the page (16 Dec: the QuickNode URL was in the public bundle). Only reads pass; a wallet sends through its own RPC.
 * Identical calls within a couple of seconds share one answer, so many open tabs cost one read, not one each.
 */

const READ_METHODS = new Set([
  "eth_blockNumber",
  "eth_call",
  "eth_chainId",
  "eth_estimateGas",
  "eth_feeHistory",
  "eth_gasPrice",
  "eth_getBalance",
  "eth_getBlockByHash",
  "eth_getBlockByNumber",
  "eth_getCode",
  "eth_getLogs",
  "eth_getStorageAt",
  "eth_getTransactionByHash",
  "eth_getTransactionCount",
  "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas",
  // A read: it runs calls against the head and sends nothing. Loop needs it to check a pledge and a loop together
  // (one wallet confirmation), and Increase to check its batch.
  "eth_simulateV1",
  "net_version",
])

/**
 * How long an answer is shared, by method: what cannot change (the chain id, a mined receipt, a numbered block) for an
 * hour; the head, fees and reads at the head for 4 s (a third of a Sepolia block). Every user reading the same thing
 * in that window costs the node one call between them, so the node's bill stays flat as users grow.
 */
const STABLE_MS = 3_600_000
const HEAD_MS = 4_000
function shareMs(method: string, params: unknown, result: unknown): number {
  if (method === "eth_chainId" || method === "net_version") return STABLE_MS
  if (method === "eth_getCode") return 60_000
  if (method === "eth_getTransactionReceipt" || method === "eth_getTransactionByHash") return result == null ? 2_000 : STABLE_MS
  if (method === "eth_getBlockByHash") return STABLE_MS
  if (method === "eth_getBlockByNumber") {
    const tag = Array.isArray(params) ? params[0] : undefined
    return typeof tag === "string" && tag.startsWith("0x") ? STABLE_MS : HEAD_MS
  }
  return HEAD_MS
}

const MAX_BODY_BYTES = 256_000
const MAX_BATCH = 50
/** Calls one visitor may make a minute on one server instance: a page needs a few dozen, a script draining the plan more. */
const CALLS_PER_MINUTE = 600

type RpcRequest = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown }
type Reply = { result?: unknown; error?: unknown }
const shared = new Map<string, { until: number; answer: Promise<Reply> }>()
const visitors = new Map<string, { windowStart: number; calls: number }>()

function allowed(visitor: string, calls: number, now = Date.now()): boolean {
  const v = visitors.get(visitor)
  if (!v || now - v.windowStart >= 60_000) {
    if (visitors.size > 10_000) visitors.clear()
    visitors.set(visitor, { windowStart: now, calls })
    return calls <= CALLS_PER_MINUTE
  }
  v.calls += calls
  return v.calls <= CALLS_PER_MINUTE
}

/** An upstream answer to try the next node for: a rate limit, a server error, or a refusal by plan limits. */
function unusable(status: number, reply: Reply | null): boolean {
  if (status === 429 || status >= 500 || status === 401 || status === 403 || reply === null) return true
  const message = JSON.stringify(reply.error ?? "").slice(0, 300)
  // A node that does not know a method (a free node without eth_simulateV1) hands over to the next one.
  if ((reply.error as { code?: unknown } | undefined)?.code === -32601) return true
  return /rate limit|too many requests|capacity|exceed|limit reached|pruned|method not found|not supported|does not exist/i.test(message)
}

/** Asks each node in order until one gives a usable answer; the last node's answer otherwise. */
async function ask(urls: readonly string[], call: RpcRequest): Promise<Reply> {
  let last: Reply = { error: { code: -32603, message: "Upstream RPC unavailable" } }
  for (const url of urls) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params ?? [] }),
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      })
      const reply = (await r.json().catch(() => null)) as Reply | null
      if (!unusable(r.status, reply)) return reply!
      if (reply) last = reply
    } catch {
      // This node is down or slow: the next one.
    }
  }
  return last
}

function forward(urls: readonly string[], call: RpcRequest): Promise<Reply> {
  const url = urls.join(",")
  const method = String(call.method)
  const key = `${url}|${method}|${JSON.stringify(call.params ?? [])}`
  const now = Date.now()
  const hit = shared.get(key)
  if (hit && now < hit.until) return hit.answer
  const answer = ask(urls, call)
  const entry = { until: now + HEAD_MS, answer }
  shared.set(key, entry)
  answer.then(
    (reply) => {
      if (reply.error !== undefined) shared.delete(key)
      else entry.until = Date.now() + shareMs(method, call.params, reply.result)
    },
    () => shared.delete(key),
  )
  if (shared.size > 5_000) for (const [k, v] of shared) if (now >= v.until) shared.delete(k)
  return answer
}

async function answerOne(url: readonly string[], call: RpcRequest) {
  const id = call.id ?? null
  if (typeof call.method !== "string" || !READ_METHODS.has(call.method)) {
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not available on this RPC" } }
  }
  try {
    const reply = await forward(url, call)
    return reply.error !== undefined ? { jsonrpc: "2.0", id, error: reply.error } : { jsonrpc: "2.0", id, result: reply.result }
  } catch {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: "Upstream RPC unavailable" } }
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ chain: string }> }) {
  const { chain } = await params
  const url = chain === "ethereum" || chain === "base" ? serverRpcUrls(chain) : []
  if (url.length === 0) return NextResponse.json({ error: "Unknown chain" }, { status: 404 })
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 })
  let body: RpcRequest | RpcRequest[]
  try {
    body = JSON.parse(text) as RpcRequest | RpcRequest[]
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 })
  }
  const visitor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  if (!allowed(visitor, Array.isArray(body) ? body.length : 1)) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "Too many requests" } }, { status: 429 })
  }
  if (Array.isArray(body)) {
    if (body.length > MAX_BATCH) return NextResponse.json({ error: "Batch too large" }, { status: 413 })
    return NextResponse.json(await Promise.all(body.map((call) => answerOne(url, call))))
  }
  return NextResponse.json(await answerOne(url, body))
}
