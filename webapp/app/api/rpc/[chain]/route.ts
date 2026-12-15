import { NextResponse } from "next/server"
import { serverRpcUrl } from "@/app/lib/web3/server-rpc"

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
  "net_version",
])

/** How long an answer is shared. A receipt or a block number older than this is still fresh for the app. */
const SHARE_MS = 2_000
const MAX_BODY_BYTES = 64_000
const MAX_BATCH = 50

type RpcRequest = { jsonrpc?: string; id?: unknown; method?: unknown; params?: unknown }
const shared = new Map<string, { at: number; answer: Promise<unknown> }>()

function forward(url: string, call: RpcRequest): Promise<unknown> {
  const key = `${url}|${String(call.method)}|${JSON.stringify(call.params ?? [])}`
  const now = Date.now()
  const hit = shared.get(key)
  if (hit && now - hit.at < SHARE_MS) return hit.answer
  const answer = fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: call.method, params: call.params ?? [] }),
    cache: "no-store",
  }).then((r) => r.json() as Promise<{ result?: unknown; error?: unknown }>)
  shared.set(key, { at: now, answer })
  if (shared.size > 2_000) for (const [k, v] of shared) if (now - v.at >= SHARE_MS) shared.delete(k)
  answer.catch(() => shared.delete(key))
  return answer
}

async function answerOne(url: string, call: RpcRequest) {
  const id = call.id ?? null
  if (typeof call.method !== "string" || !READ_METHODS.has(call.method)) {
    return { jsonrpc: "2.0", id, error: { code: -32601, message: "Method not available on this RPC" } }
  }
  try {
    const reply = (await forward(url, call)) as { result?: unknown; error?: unknown }
    return reply.error !== undefined ? { jsonrpc: "2.0", id, error: reply.error } : { jsonrpc: "2.0", id, result: reply.result }
  } catch {
    return { jsonrpc: "2.0", id, error: { code: -32603, message: "Upstream RPC unavailable" } }
  }
}

export async function POST(req: Request, { params }: { params: Promise<{ chain: string }> }) {
  const { chain } = await params
  const url = chain === "ethereum" || chain === "base" ? serverRpcUrl(chain) : undefined
  if (!url) return NextResponse.json({ error: "Unknown chain" }, { status: 404 })
  const text = await req.text()
  if (text.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Request too large" }, { status: 413 })
  let body: RpcRequest | RpcRequest[]
  try {
    body = JSON.parse(text) as RpcRequest | RpcRequest[]
  } catch {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 })
  }
  if (Array.isArray(body)) {
    if (body.length > MAX_BATCH) return NextResponse.json({ error: "Batch too large" }, { status: 413 })
    return NextResponse.json(await Promise.all(body.map((call) => answerOne(url, call))))
  }
  return NextResponse.json(await answerOne(url, body))
}
