import type { Address } from "viem"

/**
 * One wallet window per action. A wallet that sends atomic batches (EIP-5792 `wallet_sendCalls`, `atomic` capability
 * "supported" or "ready") gets the action's setup calls and the router call in one batch: the Spoke's
 * `setUserPositionManager` instead of its EIP-712 approval, an exact `approve` of the router instead of a permit, the
 * LP NFT's `approve` of the LPVault instead of its permit. Uniswap Extension, which warns on a batch of anything but a
 * swap and on signatures it cannot scan, gets the same calls one after another. Any other wallet signs its setup as
 * before (a Permit2 or EIP-2612 signature, the Spoke's and the NFT manager's permits).
 *
 * - `atomic`: one `wallet_sendCalls` with `forceAtomic`;
 * - `sequential`: each call its own transaction, in order (no signature screen);
 * - null: no call queue, setup signed.
 */
export type CallMode = "atomic" | "sequential"

/** What a batch holds: a swap through the Universal Router, or any other action. */
export type BatchKind = "swap" | "action"

/** Whether `wallet_getCapabilities` of one chain allows an atomic batch: supported now, or once the account upgrades. */
export function supportsAtomicBatch(capabilities: { atomic?: { status?: string } | undefined } | null | undefined): boolean {
  const status = capabilities?.atomic?.status
  return status === "supported" || status === "ready"
}

/** `wallet_sendCalls` errors (EIP-5792 / EIP-7702) that mean the wallet cannot batch: the calls go one by one. */
const BATCH_UNSUPPORTED_CODES = new Set([4200, 5700, 5710, 5750, 5760])

export function isBatchUnsupported(error: unknown): boolean {
  for (let e = error as { code?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; e = e.cause as typeof e, depth++) {
    if (typeof e.code === "number" && BATCH_UNSUPPORTED_CODES.has(e.code)) return true
  }
  return false
}

/**
 * Uniswap Extension shows "this request contains multiple transactions and could transfer assets" on every
 * `wallet_sendCalls` with more than one call, unless exactly one call is a Universal Router swap. Its other batches go
 * one call at a time instead.
 */
export function warnsOnMultiCallBatch(connector: { id?: string; name?: string } | null | undefined): boolean {
  if (!connector) return false
  return connector.id === "org.uniswap.app" || /uniswap/i.test(connector.name ?? "")
}

/** The call mode of a wallet from its capabilities and connector, for one kind of batch; null when it signs its setup. */
export function callModeOf(args: {
  capabilities: { atomic?: { status?: string } | undefined } | null | undefined
  connector: { id?: string; name?: string } | null | undefined
  kind: BatchKind
}): CallMode | null {
  const warns = warnsOnMultiCallBatch(args.connector)
  if (supportsAtomicBatch(args.capabilities) && !(args.kind === "action" && warns)) return "atomic"
  return warns ? "sequential" : null
}

type Probe = (chainId: number, kind: BatchKind) => Promise<CallMode | null>

type Capabilities = { atomic?: { status?: string } } | null

/** `wallet_getCapabilities` answers, per connector, account and chain; null for a wallet without EIP-5792. */
const cached = new Map<string, Capabilities>()

/** Accounts and chains whose wallet turned a batch down as unsupported (`:account:chainId`). */
const refused = new Set<string>()

const accountChain = (account: string, chainId: number) => `:${account.toLowerCase()}:${chainId}`

/** Where a refusal outlives a reload in the tab, for an hour: a wallet may learn batches later. */
const REFUSED_KEY = "avana:batch-refused"
const REFUSED_FOR_MS = 60 * 60 * 1000

function keptRefusals(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(REFUSED_KEY) ?? "{}")
    if (!value || typeof value !== "object") return {}
    const now = Date.now()
    return Object.fromEntries(
      Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number" && now - entry[1] < REFUSED_FOR_MS),
    )
  } catch {
    return {}
  }
}

function wasRefused(tail: string): boolean {
  if (refused.has(tail)) return true
  if (typeof window === "undefined" || !(tail in keptRefusals())) return false
  refused.add(tail)
  return true
}

/** How many batches were turned down this session: a review planned before the last one plans again. */
let refusals = 0
const refusalListeners = new Set<() => void>()

export function batchRefusals(): number {
  return refusals
}

export function subscribeBatchRefusals(listener: () => void): () => void {
  refusalListeners.add(listener)
  return () => {
    refusalListeners.delete(listener)
  }
}

/** A wallet turned a batch down as unsupported: its later actions on that chain are planned and sent without one. */
export function markBatchRefused(account: string, chainId: number) {
  const tail = accountChain(account, chainId)
  refused.add(tail)
  for (const key of [...planned.keys()]) if (key.startsWith(`${chainId}:`)) planned.delete(key)
  refusals += 1
  for (const listener of [...refusalListeners]) listener()
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.setItem(REFUSED_KEY, JSON.stringify({ ...keptRefusals(), [tail]: Date.now() }))
  } catch {
    // Storage full or blocked: the refusal holds for this page.
  }
}

/** JSON-RPC and EIP-1193 codes for a method the wallet does not have. */
const METHOD_MISSING_CODES = new Set([4200, -32601, -32004])

/**
 * Whether a failed `wallet_getCapabilities` means the wallet has no such method (so no batches), not a wallet that is
 * locked, still starting or turned the request down, which is asked again on the next action.
 */
export function isMethodMissing(error: unknown): boolean {
  for (let e = error as { code?: unknown; message?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; e = e.cause as typeof e, depth++) {
    if (typeof e.code === "number" && METHOD_MISSING_CODES.has(e.code)) return true
    if (typeof e.message === "string" && /not supported|unsupported|not implemented|method not found|does not exist/i.test(e.message)) return true
  }
  return false
}

/** The capabilities `connectedWalletCallMode` reads, through the session's cache. */
export async function cachedCapabilities(
  key: { connectorId: string; account: string; chainId: number },
  ask: () => Promise<unknown>,
): Promise<Capabilities> {
  const tail = accountChain(key.account, key.chainId)
  if (wasRefused(tail)) return { atomic: { status: "unsupported" } }
  const id = `${key.connectorId}${tail}`
  const kept = cached.get(id)
  if (kept !== undefined) return kept
  let capabilities: Capabilities
  try {
    capabilities = ((await ask()) ?? null) as Capabilities
  } catch (error) {
    // A wallet without EIP-5792: no batches, and not asked again this session. Any other failure: no batch this time.
    if (!isMethodMissing(error)) return null
    capabilities = null
  }
  cached.set(id, capabilities)
  return capabilities
}

async function connectedWalletCallMode(chainId: number, kind: BatchKind): Promise<CallMode | null> {
  const [{ getAccount, getCapabilities }, { wagmiConfig }] = await Promise.all([import("wagmi/actions"), import("@/app/lib/web3/web3-provider")])
  const account = getAccount(wagmiConfig)
  if (account.status !== "connected" || !account.address) return null
  const address = account.address as Address
  const capabilities = await cachedCapabilities({ connectorId: account.connector?.id ?? "", account: address, chainId }, () =>
    getCapabilities(wagmiConfig, { account: address, chainId: chainId as never }),
  )
  return callModeOf({ capabilities, connector: account.connector ?? null, kind })
}

let probe: Probe = connectedWalletCallMode

/** The mode the last review planned with, per chain and kind of batch (`chainId:kind`). */
const planned = new Map<string, CallMode | null>()

/**
 * How the connected wallet takes an action's calls on `chainId`, for a review's plan; null when it signs its setup, or
 * with no wallet connected. The capabilities are asked once per wallet, account and chain.
 */
export async function walletCallMode(chainId: number, kind: BatchKind = "action"): Promise<CallMode | null> {
  const mode = await probe(chainId, kind).catch(() => null)
  planned.set(`${chainId}:${kind}`, mode)
  return mode
}

/**
 * The mode a send uses: the one its review planned with, so the card's rows and the wallet's windows always agree (a
 * capabilities read that failed once never splits them). Asked anew when nothing was planned or a batch was refused.
 */
export async function sendCallMode(chainId: number, kind: BatchKind = "action"): Promise<CallMode | null> {
  const key = `${chainId}:${kind}`
  return planned.has(key) ? (planned.get(key) ?? null) : walletCallMode(chainId, kind)
}

/** Replaces how the connected wallet is asked (tests); `undefined` restores the wallet's own answer. */
export function setCallModeProbe(next: Probe | undefined) {
  probe = next ?? connectedWalletCallMode
  cached.clear()
  refused.clear()
  planned.clear()
  if (typeof window !== "undefined") window.sessionStorage.removeItem(REFUSED_KEY)
}
