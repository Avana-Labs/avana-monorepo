import "server-only"
import { keccak256, type Hex } from "viem"
import type { Rpc } from "./chain"

/**
 * The faucet's answer to a busy RPC (QuickNode answers 429 when the shared endpoint is over its rate, 8 Dec 2026): every
 * read and send of a grant is asked again with a growing wait, while the error is one a later try can pass (a rate
 * limit, a timeout, a node error, a dropped connection). A revert or a bad request is final at once.
 */

export interface RetryOptions {
  /** Tries in all, the first included. */
  readonly attempts?: number
  /** The first wait; each next one doubles, up to `maxDelayMs`. */
  readonly baseDelayMs?: number
  readonly maxDelayMs?: number
  readonly sleep?: (ms: number) => Promise<void>
}

const DEFAULTS = { attempts: 6, baseDelayMs: 500, maxDelayMs: 8_000 }
const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

const TRANSIENT_STATUS = new Set([408, 425, 429, 500, 502, 503, 504])
/** JSON-RPC codes of a busy or failing node: limit exceeded, internal error, resource unavailable. */
const TRANSIENT_CODES = new Set([-32005, -32603, -32002, -32004])
const TRANSIENT_TEXT =
  /\b429\b|too many requests|rate.?limit|request limit|exceeded .*capacity|timed? ?out|timeout|temporar|unavailable|busy|header not found|econnreset|econnrefused|etimedout|socket hang up|fetch failed|network error|bad gateway|gateway/i
const FINAL_TEXT = /execution reverted|revert|insufficient funds|invalid (argument|params|sender|signature)|intrinsic gas|waiting for transaction/i

function walk(error: unknown): unknown[] {
  const out: unknown[] = []
  let e: unknown = error
  for (let depth = 0; e && depth < 6; depth++) {
    out.push(e)
    e = (e as { cause?: unknown }).cause
  }
  return out
}

/**
 * True when the error is one a later try may pass: a rate limit, a timeout, a node error or a dropped connection. A
 * receipt that did not come in time is final here: asked again, one slow transaction held a grant for six times its
 * wait, past the route's 300 s (S7-03).
 */
export function isTransientRpcError(error: unknown): boolean {
  const chain = walk(error)
  const text = chain.map((e) => (e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e))).join(" ")
  if (FINAL_TEXT.test(text)) return false
  for (const e of chain) {
    const status = (e as { status?: unknown }).status
    if (typeof status === "number" && TRANSIENT_STATUS.has(status)) return true
    const code = (e as { code?: unknown }).code
    if (typeof code === "number" && TRANSIENT_CODES.has(code)) return true
  }
  return TRANSIENT_TEXT.test(text)
}

/** Runs `action`, asking again on a transient RPC error with a doubling wait; the last error is thrown. */
export async function withRetry<T>(action: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? DEFAULTS.attempts)
  const base = options.baseDelayMs ?? DEFAULTS.baseDelayMs
  const max = options.maxDelayMs ?? DEFAULTS.maxDelayMs
  const sleep = options.sleep ?? sleepFor
  for (let attempt = 1; ; attempt++) {
    try {
      return await action()
    } catch (error) {
      if (attempt >= attempts || !isTransientRpcError(error)) throw error
      await sleep(Math.min(max, base * 2 ** (attempt - 1)))
    }
  }
}

/** The RPC with each read answered once: a grant's lines read the same pools, tokens and feeds. A failed read is asked again. */
export function onceRpc(rpc: Rpc): Rpc {
  const answers = new Map<string, Promise<unknown>>()
  return {
    request(args) {
      const key = JSON.stringify([args.method, args.params ?? []])
      const known = answers.get(key)
      if (known) return known
      const asked = rpc.request(args)
      answers.set(key, asked)
      asked.catch(() => answers.delete(key))
      return asked
    },
  }
}

/** The RPC with every request asked again on a transient error. */
export function retryingRpc(rpc: Rpc, options: RetryOptions = {}): Rpc {
  return { request: (args) => withRetry(() => rpc.request(args), options) }
}

/** A node that already has the transaction: it was sent by an earlier try whose answer was lost (a 429 or a timeout). */
const ALREADY_SENT = /already known|known transaction|nonce too low|already imported|transaction already exists/i

/**
 * Sends a signed transaction, asking again on a transient error. The signed bytes never change between tries, so the
 * hash is known before the first send; a later try that answers "already known" or "nonce too low" means an earlier
 * try reached the node, and the transaction counts as sent.
 */
export async function sendRawWithRetry(rpc: Rpc, signed: Hex, options: RetryOptions = {}): Promise<Hex> {
  const hash = keccak256(signed)
  let tried = false
  return withRetry(async () => {
    const first = !tried
    tried = true
    try {
      return (await rpc.request({ method: "eth_sendRawTransaction", params: [signed] })) as Hex
    } catch (error) {
      const text = walk(error)
        .map((e) => (e instanceof Error ? `${e.message} ${(e as { details?: string }).details ?? ""}` : String(e)))
        .join(" ")
      // "already known" is the node holding this very transaction; "nonce too low" counts only on a resend, when an
      // earlier try may have landed it.
      if (/already known|known transaction|already imported|transaction already exists/i.test(text)) return hash
      if (!first && ALREADY_SENT.test(text)) return hash
      throw error
    }
  }, options)
}
