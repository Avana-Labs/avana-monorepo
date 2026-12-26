import { createHash } from "node:crypto"
import { NextResponse } from "next/server"
import { chainIds } from "@/app/lib/chains"
import { serverFreeRpcUrls, serverRpcUrl, serverRpcUrls } from "@/app/lib/web3/server-rpc"
import { HISTORY_LOG_CONTRACTS, TRANSFER_TOPIC } from "./history-contracts"
import { assertSameOrigin, clientKey } from "../../_lib/request-guards"

/** The browser's RPC: forwards read calls to the chain's node, so the node's key stays on the server and never ships in the page (the QuickNode URL was in the public bundle). */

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
  "eth_simulateV1",
  "net_version",
])

/** How long an answer is shared, by method: what cannot change (the chain id, a mined receipt, a numbered block) for an hour; a read at a numbered block for a minute (only a replaced block changes it, and pages move on by then); the head, fees and reads at the head for 4 s (a third of a Sepolia block). */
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
    return isNumbered(tag) && whole !== true ? STABLE_MS : HEAD_MS
  }
  if (method === "eth_call" || method === "eth_getBalance") return isNumbered(Array.isArray(params) && params[1]) ? NUMBERED_MS : HEAD_MS
  return HEAD_MS
}

/** What the paid node may answer when every free node failed: reads that are the same for every visitor (the head, fees, a block, a transaction by its hash), which the sharing above keeps to a few calls a minute per instance whatever the number of visitors. `eth_getLogs` is decided by paidMayReadLogs. */
const PAID_METHODS = new Set([
  "eth_blockNumber",
  "eth_chainId",
  "eth_feeHistory",
  "eth_gasPrice",
  "eth_getBlockByHash",
  "eth_getBlockByNumber",
  "eth_getTransactionByHash",
  "eth_getTransactionReceipt",
  "eth_maxPriorityFeePerGas",
  "net_version",
])
const paidMayAnswer = (method: string, params: unknown, chainId: number) =>
  method === "eth_getLogs" ? paidMayReadLogs(params, chainId) : PAID_METHODS.has(method) || process.env.RPC_PAID_USER_READS?.trim() === "1"

/** The widest block range of the app's windowed `eth_getLogs` (LOG_RANGE in swap-system/chain-wallet-balances.ts). */
const MAX_PAID_LOG_BLOCKS = 5_000n
const HEAD_TAGS = new Set(["latest", "pending", "safe", "finalized"])
type LogFilter = { address?: unknown; topics?: unknown; fromBlock?: unknown; toBlock?: unknown; blockHash?: unknown }

/** A filter end as a block number, "head" for the chain's head (also when left out), or null when it is not one. */
function logBlock(tag: unknown): bigint | "head" | null {
  if (tag === undefined || tag === null) return "head"
  if (typeof tag !== "string") return null
  if (HEAD_TAGS.has(tag)) return "head"
  if (tag === "earliest") return 0n
  return /^0x[0-9a-fA-F]{1,16}$/.test(tag) ? BigInt(tag) : null
}

/** How many blocks a filter spans; null when that cannot be told without the head (a number to the head). */
function logSpan(filter: LogFilter): bigint | null {
  if (typeof filter.blockHash === "string") return 1n
  const from = logBlock(filter.fromBlock)
  const to = logBlock(filter.toBlock)
  if (from === null || to === null) return null
  if (from === "head" || to === "head") return from === to ? 1n : null
  return to >= from ? to - from + 1n : 0n
}

/** A topic holding one address: 12 zero bytes, then the address. */
const isAddressTopic = (topic: unknown) => typeof topic === "string" && /^0x0{24}[0-9a-fA-F]{40}$/.test(topic)

/**
 * The app's own history read, exactly as it asks it: one of the chain's LP-NFT contracts (HISTORY_LOG_CONTRACTS), its
 * ERC-721 Transfer to one wallet, from a block (0 the first time) up to a numbered block or the head.
 */
function readsOneHolder(filter: LogFilter, chainId: number): boolean {
  if (typeof filter.address !== "string" || !HISTORY_LOG_CONTRACTS[chainId]?.has(filter.address.toLowerCase())) return false
  const topics = filter.topics
  // viem sends the unset token id as a trailing null.
  if (!Array.isArray(topics) || topics.length < 3 || topics.length > 4 || topics[3] != null) return false
  if (typeof topics[0] !== "string" || topics[0].toLowerCase() !== TRANSFER_TOPIC || topics[1] != null || !isAddressTopic(topics[2])) return false
  if (filter.blockHash !== undefined) return false
  const from = logBlock(filter.fromBlock ?? "0x0")
  const to = logBlock(filter.toBlock)
  if (typeof from !== "bigint" || to === null) return false
  return to === "head" || to >= from
}

/**
 * Whether the paid node may answer an `eth_getLogs`: a range of at most MAX_PAID_LOG_BLOCKS, or the app's own history read
 * (no free node serves history from block 0; the device keeps the answer and later reads only the newer blocks). Any other
 * wide range goes to the free node(s) only.
 */
function paidMayReadLogs(params: unknown, chainId: number): boolean {
  const filter = Array.isArray(params) ? params[0] : undefined
  if (typeof filter !== "object" || filter === null) return false
  const span = logSpan(filter as LogFilter)
  return (span !== null && span <= MAX_PAID_LOG_BLOCKS) || readsOneHolder(filter as LogFilter, chainId)
}

const MAX_BODY_BYTES = 256_000
const MAX_BATCH = 50
/** How long one node may take on a read before the next is asked: a read answers in well under a second. */
const NODE_TIMEOUT_MS = 2_500
/** A node that failed, timed out or rate limited is passed over this long, so a down node costs each call nothing. */
const NODE_COOLDOWN_MS = 30_000
/** Answers kept at once, and the longest one kept. */
const MAX_SHARED = 2_000
const MAX_SHARED_CHARS = 100_000
/** A failed answer is shared this long, so one failing read is not re-asked once per visitor. */
const ERROR_SHARE_MS = 2_000
/** The paid node's budget on this instance, calls a minute (RPC_PAID_CALLS_PER_MINUTE, default 600): past it, the minute's remaining reads go to the free node(s) only. */
const PAID_CALLS_PER_MINUTE = 600
function paidBudget(): number {
  const n = Number(process.env.RPC_PAID_CALLS_PER_MINUTE)
  return Number.isFinite(n) && n >= 0 && process.env.RPC_PAID_CALLS_PER_MINUTE?.trim() ? n : PAID_CALLS_PER_MINUTE
}

/** One visitor's share of it: one script asking for history used the whole minute and left everyone else without. */
const PAID_CALLS_PER_VISITOR = 60

const FIXED_READS = new Set(["eth_blockNumber", "eth_chainId", "eth_gasPrice", "eth_maxPriorityFeePerGas", "net_version"])
const callerWrote = (call: RpcRequest) => !FIXED_READS.has(String(call.method)) || (Array.isArray(call.params) ? call.params.length > 0 : call.params != null)

type RpcRequest = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown }
type Reply = { result?: unknown; error?: unknown }
const shared = new Map<string, { until: number; answer: Promise<Reply> }>()
const visitors = new Map<string, { windowStart: number; calls: number; paid: number }>()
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

/** Counts a visitor's calls for its share of the paid node (spendPaid). Never a refusal: an office or a carrier puts hundreds of people behind one address, and past its share a visitor's reads go to the free node(s) only. */
function countVisitor(visitor: string, calls: number, now = Date.now()) {
  const v = visitors.get(visitor)
  if (!v || now - v.windowStart >= 60_000) {
    if (visitors.size > 10_000) visitors.clear()
    visitors.set(visitor, { windowStart: now, calls, paid: 0 })
    return
  }
  v.calls += calls
}

function isBehind(reply: Reply | null): boolean {
  return /header not found|unknown block|block not found|after last accepted block/i.test(JSON.stringify(reply?.error ?? "").slice(0, 300))
}

function isExecutionError(reply: Reply): boolean {
  const code = (reply.error as { code?: unknown } | undefined)?.code
  return code === 3 || /revert|gas required exceeds|insufficient funds/i.test(JSON.stringify(reply.error ?? ""))
}

/** The node itself is down or refusing everyone, not this one request: only that sends it to cool down. */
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
  if ((reply.error as { code?: unknown } | undefined)?.code === -32601) return true
  return /rate limit|too many requests|capacity|exceed|limit reached|pruned|method not found|not supported|does not exist/i.test(message)
}

/** Whether the node is passed over from now. One visitor's crafted calls must not do that to a node for everyone, so a "maybe" counts only when a second visitor met the same there. */
function coolsDown(url: string, trouble: boolean | "maybe", visitor: string, now = Date.now()): boolean {
  if (trouble !== "maybe") return trouble
  const before = slow.get(url)
  slow.set(url, { visitor, at: now })
  return before !== undefined && before.visitor !== visitor && now - before.at < NODE_COOLDOWN_MS
}

/** Asks each node in order until one gives a usable answer; the last node's answer otherwise. */
async function ask(urls: readonly string[], free: ReadonlySet<string>, call: RpcRequest, visitor: string, chainId: number): Promise<Reply> {
  let last: Reply = { error: { code: -32603, message: "Upstream RPC unavailable" } }
  const now = Date.now()
  const paidAllowed = paidMayAnswer(String(call.method), call.params, chainId)
  const open = urls.filter((u) => (cooling.get(u) ?? 0) <= now && (paidAllowed || free.has(u)))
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
    } catch {
      if (coolsDown(url, callerWrote(call) ? "maybe" : true, visitor)) cooling.set(url, Date.now() + NODE_COOLDOWN_MS)
    }
  }
  return last
}

/** An answer's size as sent: a crafted call can return a huge array or object, not only a long string. */
function replyChars(reply: Reply): number {
  try {
    return JSON.stringify(reply.result ?? reply.error ?? null)?.length ?? 0
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

function forward(urls: readonly string[], free: ReadonlySet<string>, call: RpcRequest, visitor: string, chainId: number): Promise<Reply> {
  const method = String(call.method)
  // Hashed: a key as long as the largest request, 2,000 times over, would fill this instance's memory.
  const key = createHash("sha256").update(`${urls.join(",")}|${method}|${JSON.stringify(call.params ?? [])}`).digest("base64")
  // The pending nonce changes with every send: always asked fresh.
  const pendingNonce = method === "eth_getTransactionCount" && Array.isArray(call.params) && call.params[1] === "pending"
  const now = Date.now()
  const hit = shared.get(key)
  if (!pendingNonce && hit && now < hit.until) {
    shared.delete(key)
    shared.set(key, hit)
    return hit.answer
  }
  const answer = ask(urls, free, call, visitor, chainId)
  if (pendingNonce) return answer
  const entry = { until: now + HEAD_MS, answer }
  shared.set(key, entry)
  answer.then(
    (reply) => {
      // An answer the size of a whole block or a crafted call's return would fill this instance's memory: never kept.
      if (replyChars(reply) > MAX_SHARED_CHARS) {
        entry.until = 0
        if (shared.get(key) === entry) shared.delete(key)
      } else if (isBehind(reply)) entry.until = 0
      else if (reply.error !== undefined) entry.until = Date.now() + ERROR_SHARE_MS
      else entry.until = Date.now() + shareMs(method, call.params, reply.result)
    },
    () => shared.delete(key),
  )
  if (shared.size > MAX_SHARED) {
    for (const [k, v] of shared) if (now >= v.until) shared.delete(k)
    for (const k of shared.keys()) {
      if (shared.size <= MAX_SHARED) break
      shared.delete(k)
    }
  }
  return answer
}

async function answerOne(url: readonly string[], free: ReadonlySet<string>, call: RpcRequest, visitor: string, chainId: number) {
  const id = call.id ?? null
  if (typeof call.method !== "string" || !READ_METHODS.has(call.method)) {
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not available on this RPC" } }
  }
  try {
    const reply = await forward(url, free, call, visitor, chainId)
    return reply.error !== undefined ? { jsonrpc: "2.0", id, error: reply.error } : { jsonrpc: "2.0", id, result: reply.result }
  } catch {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: "Upstream RPC unavailable" } }
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ chain: string }> }) {
  // The app's own pages only: any other site or script used the relay as a free node of its own.
  if (!assertSameOrigin(req)) return NextResponse.json({ error: "origin not allowed" }, { status: 403 })
  const { chain } = await params
  const known = chain === "ethereum" || (chain === "base" && Boolean(serverRpcUrl("base") || process.env.RPC_BASE_FREE?.trim()))
  const freeUrls = known ? serverFreeRpcUrls(chain) : []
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
  countVisitor(visitor, Array.isArray(body) ? body.length : 1)
  const chainId = chainIds()[chain as "ethereum" | "base"]
  if (Array.isArray(body)) {
    return NextResponse.json(await Promise.all(body.map((call) => answerOne(url, free, call, visitor, chainId))))
  }
  return NextResponse.json(await answerOne(url, free, body, visitor, chainId))
}
