import { createHash } from "node:crypto"
import { NextResponse } from "next/server"
import { serverFreeRpcUrls, serverRpcUrl, serverRpcUrls } from "@/app/lib/web3/server-rpc"
import { assertSameOrigin, clientKey } from "../../_lib/request-guards"

/**
 * The browser's RPC: forwards read calls to the chain's node, so the node's key stays on the server and never ships in
 * the page (the QuickNode URL was in the public bundle). Only reads pass; a wallet sends through its own RPC.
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
  if (method === "eth_getBlockByHash") return Array.isArray(params) && params[1] === true ? HEAD_MS : STABLE_MS
  if (method === "eth_getBlockByNumber") {
    const [tag, whole] = Array.isArray(params) ? params : []
    // With every transaction in it a block is hundreds of KB, and no page asks for one: it is not kept.
    return isNumbered(tag) && whole !== true ? STABLE_MS : HEAD_MS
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
/** Answers kept at once, and the longest one kept. */
const MAX_SHARED = 2_000
const MAX_SHARED_CHARS = 100_000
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

/** One visitor's share of it: one script asking for history used the whole minute and left everyone else without. */
const PAID_CALLS_PER_VISITOR = 60

/** Whether the caller wrote any of the request: one with parameters that goes wrong says nothing sure about the node. */
const callerWrote = (call: RpcRequest) => (Array.isArray(call.params) ? call.params.length > 0 : call.params != null)

type RpcRequest = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown }
type Reply = { result?: unknown; error?: unknown }
const shared = new Map<string, { until: number; answer: Promise<Reply> }>()
const visitors = new Map<string, { windowStart: number; calls: number; paid: number }>()
/** The last visitor whose own call went wrong on a node, in a way the call itself can cause. */
const slow = new Map<string, { visitor: string; at: number }>()
const cooling = new Map<string, number>()
const paid = { windowStart: 0, calls: 0 }

/** Counts one call to a paid node; false once this minute's budget, or this visitor's share of it, is spent. */
function spendPaid(visitor: string, now = Date.now()): boolean {
  if (now - paid.windowStart >= 60_000) {
    paid.windowStart = now
    paid.calls = 0
  }
  const own = visitors.get(visitor)
  if (paid.calls >= paidBudget() || (own && own.paid >= PAID_CALLS_PER_VISITOR)) return false
  paid.calls++
  if (own) own.paid++
  return true
}

function allowed(visitor: string, calls: number, now = Date.now()): boolean {
  const v = visitors.get(visitor)
  if (!v || now - v.windowStart >= 60_000) {
    if (visitors.size > 10_000) visitors.clear()
    visitors.set(visitor, { windowStart: now, calls, paid: 0 })
    return calls <= CALLS_PER_MINUTE
  }
  v.calls += calls
  return v.calls <= CALLS_PER_MINUTE
}

/** A node that does not have the block asked for yet: the next one may, and this one will in a moment. */
function isBehind(reply: Reply | null): boolean {
  return /header not found|unknown block|block not found|after last accepted block/i.test(JSON.stringify(reply?.error ?? "").slice(0, 300))
}

/**
 * The call itself failed on the chain ("transfer amount exceeds balance"): every node says the same, so it is the
 * answer. Its text is the caller's to write, so none of it may be read as the node's own trouble: one crafted call used
 * to send every free node to cool down.
 */
function isExecutionError(reply: Reply): boolean {
  const code = (reply.error as { code?: unknown } | undefined)?.code
  return code === 3 || /revert|gas required exceeds|insufficient funds/i.test(JSON.stringify(reply.error ?? ""))
}

/**
 * The node itself is down or refusing everyone, not this one request: only that sends it to cool down. "maybe" where the
 * caller's own request can bring it about: a call of theirs that breaks the answer, or their words back in an error.
 */
function nodeInTrouble(call: RpcRequest, status: number, reply: Reply | null): boolean | "maybe" {
  if (status === 429) return true
  const refused = status === 401 || status === 403
  if (status >= 500 || reply === null || refused) return callerWrote(call) ? "maybe" : true
  if (reply.error === undefined) return false
  return !isExecutionError(reply) && /rate limit|too many requests|capacity/i.test(JSON.stringify(reply.error).slice(0, 300)) && "maybe"
}

/** An upstream answer to try the next node for: a rate limit, a server error, or a refusal by plan limits. */
function unusable(status: number, reply: Reply | null): boolean {
  if (status === 429 || status >= 500 || reply === null) return true
  if (reply.error !== undefined && isExecutionError(reply)) return false
  if (status === 401 || status === 403 || isBehind(reply)) return true
  const message = JSON.stringify(reply.error ?? "").slice(0, 300)
  // A node that does not know a method (a free node without eth_simulateV1) hands over to the next one.
  if ((reply.error as { code?: unknown } | undefined)?.code === -32601) return true
  return /rate limit|too many requests|capacity|exceed|limit reached|pruned|method not found|not supported|does not exist/i.test(message)
}

/** Whether a call that got no answer says the node is down: "maybe" when the caller could write one that never ends. */
const noAnswer = (call: RpcRequest, error: unknown): true | "maybe" =>
  (error as { name?: unknown } | null)?.name === "TimeoutError" && callerWrote(call) ? "maybe" : true

/**
 * Whether the node is passed over from now. One visitor's crafted calls must not do that to a node for everyone, so a
 * "maybe" counts only when a second visitor met the same there.
 */
function coolsDown(url: string, trouble: boolean | "maybe", visitor: string, now = Date.now()): boolean {
  if (trouble !== "maybe") return trouble
  const before = slow.get(url)
  slow.set(url, { visitor, at: now })
  return before !== undefined && before.visitor !== visitor && now - before.at < NODE_COOLDOWN_MS
}

/** Asks each node in order until one gives a usable answer; the last node's answer otherwise. */
async function ask(urls: readonly string[], free: ReadonlySet<string>, call: RpcRequest, visitor: string): Promise<Reply> {
  let last: Reply = { error: { code: -32603, message: "Upstream RPC unavailable" } }
  const now = Date.now()
  const paidAllowed = paidMayAnswer(String(call.method))
  const open = urls.filter((u) => (cooling.get(u) ?? 0) <= now && (paidAllowed || free.has(u)))
  // The nodes cooling down come last, tried anyway rather than fail outright: one may be back, and the paid node may
  // have spent its minute.
  for (const url of [...open, ...urls.filter((u) => !open.includes(u))]) {
    if (!free.has(url) && (!paidAllowed || !spendPaid(visitor))) continue
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params ?? [] }),
        cache: "no-store",
        signal: AbortSignal.timeout(NODE_TIMEOUT_MS),
      })
      const reply = (await r.json().catch((error: unknown) => {
        if ((error as { name?: unknown } | null)?.name === "TimeoutError") throw error
        return null
      })) as Reply | null
      if (!unusable(r.status, reply)) {
        cooling.delete(url)
        return reply!
      }
      if (coolsDown(url, nodeInTrouble(call, r.status, reply), visitor)) cooling.set(url, Date.now() + NODE_COOLDOWN_MS)
      if (reply) last = reply
    } catch (error) {
      // This node is down or slow: passed over for a while, and the next one asked.
      if (coolsDown(url, noAnswer(call, error), visitor)) cooling.set(url, Date.now() + NODE_COOLDOWN_MS)
    }
  }
  return last
}

function forward(urls: readonly string[], free: ReadonlySet<string>, call: RpcRequest, visitor: string): Promise<Reply> {
  const method = String(call.method)
  // Hashed: a key as long as the largest request, 2,000 times over, would fill this instance's memory.
  const key = createHash("sha256").update(`${urls.join(",")}|${method}|${JSON.stringify(call.params ?? [])}`).digest("base64")
  // The pending nonce changes with every send: always asked fresh.
  const pendingNonce = method === "eth_getTransactionCount" && Array.isArray(call.params) && call.params[1] === "pending"
  const now = Date.now()
  const hit = shared.get(key)
  if (!pendingNonce && hit && now < hit.until) {
    // Last asked, last to go: what every page reads stays while a flood of one-off reads passes through.
    shared.delete(key)
    shared.set(key, hit)
    return hit.answer
  }
  const answer = ask(urls, free, call, visitor)
  if (pendingNonce) return answer
  const entry = { until: now + HEAD_MS, answer }
  shared.set(key, entry)
  answer.then(
    (reply) => {
      // An answer the size of a whole block or a crafted call's return would fill this instance's memory.
      if (typeof reply.result === "string" && reply.result.length > MAX_SHARED_CHARS) entry.until = 0
      else if (isBehind(reply)) entry.until = 0
      else if (reply.error !== undefined) entry.until = Date.now() + ERROR_SHARE_MS
      else entry.until = Date.now() + shareMs(method, call.params, reply.result)
    },
    () => shared.delete(key),
  )
  if (shared.size > MAX_SHARED) {
    for (const [k, v] of shared) if (now >= v.until) shared.delete(k)
    // Still too many: those not asked for the longest go, so no visitor can grow this without end.
    for (const k of shared.keys()) {
      if (shared.size <= MAX_SHARED) break
      shared.delete(k)
    }
  }
  return answer
}

async function answerOne(url: readonly string[], free: ReadonlySet<string>, call: RpcRequest, visitor: string) {
  const id = call.id ?? null
  if (typeof call.method !== "string" || !READ_METHODS.has(call.method)) {
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not available on this RPC" } }
  }
  try {
    const reply = await forward(url, free, call, visitor)
    return reply.error !== undefined ? { jsonrpc: "2.0", id, error: reply.error } : { jsonrpc: "2.0", id, result: reply.result }
  } catch {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: "Upstream RPC unavailable" } }
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ chain: string }> }) {
  // The app's own pages only: any other site or script used the relay as a free node of its own.
  if (!assertSameOrigin(req)) return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  const { chain } = await params
  // Base answers only on a build that has a Base node: the live app has no Base market to read.
  const known = chain === "ethereum" || (chain === "base" && Boolean(serverRpcUrl("base") || process.env.RPC_BASE_FREE?.trim()))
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
  const visitor = clientKey(req)
  if (!allowed(visitor, Array.isArray(body) ? body.length : 1)) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32005, message: "Too many requests" } }, { status: 429 })
  }
  if (Array.isArray(body)) {
    return NextResponse.json(await Promise.all(body.map((call) => answerOne(url, free, call, visitor))))
  }
  return NextResponse.json(await answerOne(url, free, body, visitor))
}
