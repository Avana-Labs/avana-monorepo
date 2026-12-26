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

/** A wallet turned a batch down as unsupported: its later actions on that chain are planned and sent without one. */
export function markBatchRefused(account: string, chainId: number) {
  refused.add(accountChain(account, chainId))
}

/** The capabilities `connectedWalletCallMode` reads, through the session's cache. */
export async function cachedCapabilities(
  key: { connectorId: string; account: string; chainId: number },
  ask: () => Promise<unknown>,
): Promise<Capabilities> {
  const tail = accountChain(key.account, key.chainId)
  if (refused.has(tail)) return { atomic: { status: "unsupported" } }
  const id = `${key.connectorId}${tail}`
  const kept = cached.get(id)
  if (kept !== undefined) return kept
  let capabilities: Capabilities
  try {
    capabilities = ((await ask()) ?? null) as Capabilities
  } catch {
    // A wallet without EIP-5792 (or a refused request): no batches, and not asked again this session.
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

/**
 * How the connected wallet takes an action's calls on `chainId`; null when it signs its setup, or with no wallet
 * connected. The capabilities are asked once per wallet, account and chain.
 */
export async function walletCallMode(chainId: number, kind: BatchKind = "action"): Promise<CallMode | null> {
  return probe(chainId, kind).catch(() => null)
}

/** Replaces how the connected wallet is asked (tests); `undefined` restores the wallet's own answer. */
export function setCallModeProbe(next: Probe | undefined) {
  probe = next ?? connectedWalletCallMode
  cached.clear()
  refused.clear()
}
