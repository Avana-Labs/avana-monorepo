import { NextResponse } from "next/server"
import { serverFreeRpcUrls, serverRpcUrls } from "@/app/lib/web3/server-rpc"

/**
 * The browser's RPC: forwards read calls to the chain's node, so the node's key stays on the server and never ships in
 * the page (16 Dec: the QuickNode URL was in the public bundle). Only reads pass; a wallet sends through its own RPC.
 * Identical calls within a couple of seconds share one answer, so many open tabs cost one read, not one each. A node
 * that fails is passed over for 30 s, and the paid node has a per-instance budget and an off switch (RPC_PAID_DISABLED).
 *
 * The paid node never answers a read about one wallet (see PAID_METHODS): those are as many as there are visitors, so
 * they go to the free nodes alone and the paid plan's bill does not grow with the number of people using the app.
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
 * hour; a read at a numbered block for a minute (only a replaced block changes it, and pages move on by then); the
 * head, fees and reads at the head for 4 s (a third of a Sepolia block). Every user reading the same thing in that
 * window costs the node one call between them, so the node's bill stays flat as users grow.
 */
const STABLE_MS = 3_600_000
const NUMBERED_MS = 60_000
const HEAD_MS = 4_000
const isNumbered = (tag: unknown) => typeof tag === "string" && tag.startsWith("0x")
function shareMs(method: string, params: unknown, result: unknown): number {
  // The nonce at "pending" moves the moment a wallet sends: never share it, nor a "latest" answer under its key.
  if (method === "eth_getTransactionCount") return 1_000
  if (method === "eth_chainId" || method === "net_version") return STABLE_MS
  if (method === "eth_getCode") return 60_000
  if (method === "eth_getTransactionReceipt" || method === "eth_getTransactionByHash") return result == null ? 2_000 : STABLE_MS
  if (method === "eth_getBlockByHash") return STABLE_MS
  if (method === "eth_getBlockByNumber") {
    const tag = Array.isArray(params) ? params[0] : undefined
    return isNumbered(tag) ? STABLE_MS : HEAD_MS
  }
  if (method === "eth_call" || method === "eth_getBalance") return isNumbered(Array.isArray(params) && params[1]) ? NUMBERED_MS : HEAD_MS
  return HEAD_MS
}

/**
 * What the paid node may answer when every free node failed: reads that are the same for every visitor (the head, fees,
 * a block, a transaction by its hash), which the sharing above keeps to a few calls a minute per instance whatever the
 * number of visitors, and `eth_getLogs`, because no free node serves history from block 0 and a wallet asks for it once
 * per device (its v4 LP NFTs; the device keeps the answer and later reads only the newer blocks from the free node).
 * Every other read is about one wallet (its calls, balances, simulations, nonce): free nodes only, and an error the page
 * retries when they are all down. RPC_PAID_USER_READS=1 lets the paid node answer those too, within the budget below:
 * a switch for an outage of the free nodes, off by default.
 */
const PAID_METHODS = new Set([
  "eth_blockNumber",
  "eth_chainId",
  "eth_feeHistory",
  "eth_gasPrice",
  "eth_getBlockByHash",
  "eth_getBlockByNumber",
  "eth_getLogs",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas",
  "net_version",
])
const paidMayAnswer = (method: string) => PAID_METHODS.has(method) || process.env.RPC_PAID_USER_READS?.trim() === "1"

const MAX_BODY_BYTES = 256_000
const MAX_BATCH = 50
/** Calls one visitor may make a minute on one server instance: a page needs a few dozen, a script draining the plan more. */
const CALLS_PER_MINUTE = 600
/** How long one node may take on a read before the next is asked: a read answers in well under a second. */
const NODE_TIMEOUT_MS = 2_500
/** A node that failed, timed out or rate limited is passed over this long, so a down node costs each call nothing. */
const NODE_COOLDOWN_MS = 30_000
/** A failed answer is shared this long, so one failing read is not re-asked once per visitor. */
const ERROR_SHARE_MS = 2_000
/**
 * The paid node's budget on this instance, calls a minute (RPC_PAID_CALLS_PER_MINUTE, default 600): past it, the
 * minute's remaining reads go to the free node(s) only. RPC_PAID_DISABLED=1 turns the paid node off altogether.
 */
const PAID_CALLS_PER_MINUTE = 600
function paidBudget(): number {
  const n = Number(process.env.RPC_PAID_CALLS_PER_MINUTE)
  return Number.isFinite(n) && n >= 0 && process.env.RPC_PAID_CALLS_PER_MINUTE?.trim() ? n : PAID_CALLS_PER_MINUTE
}

type RpcRequest = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown }
type Reply = { result?: unknown; error?: unknown }
const shared = new Map<string, { until: number; answer: Promise<Reply> }>()
const visitors = new Map<string, { windowStart: number; calls: number }>()
const cooling = new Map<string, number>()
const paid = { windowStart: 0, calls: 0 }

/** Counts one call to a paid node; false once this minute's budget is spent. */
function spendPaid(now = Date.now()): boolean {
  if (now - paid.windowStart >= 60_000) {
    paid.windowStart = now
    paid.calls = 0
  }
  if (paid.calls >= paidBudget()) return false
  paid.calls++
  return true
}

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

/** A node that does not have the block asked for yet: the next one may, and this one will in a moment. */
function isBehind(reply: Reply | null): boolean {
  return /header not found|unknown block|block not found|after last accepted block/i.test(JSON.stringify(reply?.error ?? "").slice(0, 300))
}

/** An upstream answer to try the next node for: a rate limit, a server error, or a refusal by plan limits. */
function unusable(status: number, reply: Reply | null): boolean {
  if (status === 429 || status >= 500 || status === 401 || status === 403 || reply === null || isBehind(reply)) return true
  const message = JSON.stringify(reply.error ?? "").slice(0, 300)
  // A node that does not know a method (a free node without eth_simulateV1) hands over to the next one.
  if ((reply.error as { code?: unknown } | undefined)?.code === -32601) return true
  return /rate limit|too many requests|capacity|exceed|limit reached|pruned|method not found|not supported|does not exist/i.test(message)
}

/** Asks each node in order until one gives a usable answer; the last node's answer otherwise. */
async function ask(urls: readonly string[], free: ReadonlySet<string>, call: RpcRequest): Promise<Reply> {
  let last: Reply = { error: { code: -32603, message: "Upstream RPC unavailable" } }
  const now = Date.now()
  const open = urls.filter((u) => (cooling.get(u) ?? 0) <= now)
  // Every node cooling down: try them anyway rather than fail outright.
  const paidAllowed = paidMayAnswer(String(call.method))
  for (const url of open.length > 0 ? open : urls) {
    if (!free.has(url) && (!paidAllowed || !spendPaid())) continue
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params ?? [] }),
        cache: "no-store",
        signal: AbortSignal.timeout(NODE_TIMEOUT_MS),
      })
      const reply = (await r.json().catch(() => null)) as Reply | null
      if (!unusable(r.status, reply)) {
        cooling.delete(url)
        return reply!
      }
      // A node that lacks a method or a new block is not down: only failures and rate limits send it to cool down.
      if ((reply?.error as { code?: unknown } | undefined)?.code !== -32601 && !isBehind(reply)) cooling.set(url, Date.now() + NODE_COOLDOWN_MS)
      if (reply) last = reply
    } catch {
      // This node is down or slow: passed over for a while, and the next one asked.
      cooling.set(url, Date.now() + NODE_COOLDOWN_MS)
    }
  }
  return last
}

function forward(urls: readonly string[], free: ReadonlySet<string>, call: RpcRequest): Promise<Reply> {
  const url = urls.join(",")
  const method = String(call.method)
  const key = `${url}|${method}|${JSON.stringify(call.params ?? [])}`
  // The pending nonce changes with every send: always asked fresh.
  const pendingNonce = method === "eth_getTransactionCount" && Array.isArray(call.params) && call.params[1] === "pending"
  const now = Date.now()
  const hit = shared.get(key)
  if (!pendingNonce && hit && now < hit.until) return hit.answer
  const answer = ask(urls, free, call)
  if (pendingNonce) return answer
  const entry = { until: now + HEAD_MS, answer }
  shared.set(key, entry)
  answer.then(
    (reply) => {
      if (isBehind(reply)) entry.until = 0
      else if (reply.error !== undefined) entry.until = Date.now() + ERROR_SHARE_MS
      else entry.until = Date.now() + shareMs(method, call.params, reply.result)
    },
    () => shared.delete(key),
  )
  if (shared.size > 5_000) for (const [k, v] of shared) if (now >= v.until) shared.delete(k)
  return answer
}

async function answerOne(url: readonly string[], free: ReadonlySet<string>, call: RpcRequest) {
  const id = call.id ?? null
  if (typeof call.method !== "string" || !READ_METHODS.has(call.method)) {
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not available on this RPC" } }
  }
  try {
    const reply = await forward(url, free, call)
    return reply.error !== undefined ? { jsonrpc: "2.0", id, error: reply.error } : { jsonrpc: "2.0", id, result: reply.result }
  } catch {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: "Upstream RPC unavailable" } }
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ chain: string }> }) {
  const { chain } = await params
  const known = chain === "ethereum" || chain === "base"
  const freeUrls = known ? serverFreeRpcUrls(chain) : []
  // The kill switch: the paid node is skipped and only the free node(s) serve.
  const url = !known ? [] : process.env.RPC_PAID_DISABLED?.trim() === "1" ? freeUrls : serverRpcUrls(chain)
  const free = new Set(freeUrls)
  if (url.length === 0) return NextResponse.json({ error: "Unknown chain" }, { status: 404 })
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 })
  let body: RpcRequest | RpcRequest[]
  try {
    body = JSON.parse(text) as RpcRequest | RpcRequest[]
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 })
  }
  if (Array.isArray(body) && body.length > MAX_BATCH) return NextResponse.json({ error: "Batch too large" }, { status: 413 })
  const visitor = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown"
  if (!allowed(visitor, Array.isArray(body) ? body.length : 1)) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "Too many requests" } }, { status: 429 })
  }
  if (Array.isArray(body)) {
    return NextResponse.json(await Promise.all(body.map((call) => answerOne(url, free, call))))
  }
  return NextResponse.json(await answerOne(url, free, body))
}
