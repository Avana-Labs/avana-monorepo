import type { Address } from "viem"

/**
 * One wallet prompt per action: a wallet that sends atomic batches (EIP-5792 `wallet_sendCalls`; MetaMask through
 * EIP-7702) gets the action's setup calls (the Spoke's `setUserPositionManager`, token approvals of the router, an LP
 * NFT's approval of the LPVault) and the router call in one batch. The senders queue those calls on the wallet's
 * `batch` instead of asking for signatures or separate transactions, and `sendRouterCall` sends the queue with the
 * router call. Wallets without atomic batching keep the step-by-step path.
 */

/** Whether `wallet_getCapabilities` of one chain allows an atomic batch: supported now, or once the account upgrades. */
export function supportsAtomicBatch(capabilities: { atomic?: { status?: string } | undefined } | null | undefined): boolean {
  const status = capabilities?.atomic?.status
  return status === "supported" || status === "ready"
}

/** `wallet_sendCalls` errors (EIP-5792 / EIP-7702) that mean the wallet cannot batch: the action falls back to steps. */
const BATCH_UNSUPPORTED_CODES = new Set([4200, 5700, 5710, 5750, 5760])

export function isBatchUnsupported(error: unknown): boolean {
  for (let e = error as { code?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 8; e = e.cause as typeof e, depth++) {
    if (typeof e.code === "number" && BATCH_UNSUPPORTED_CODES.has(e.code)) return true
  }
  return false
}

/*
 * Whether the connected wallet batches on its current chain, for the review's wallet-step list (the senders check the
 * wallet of the action itself). One answer at a time: the last probe wins.
 */
type Probe = () => Promise<boolean>

async function connectedWalletBatches(): Promise<boolean> {
  const [{ getAccount, getCapabilities }, { wagmiConfig }] = await Promise.all([import("wagmi/actions"), import("@/app/lib/web3/web3-provider")])
  const account = getAccount(wagmiConfig)
  if (account.status !== "connected" || !account.address || account.chainId === undefined) return false
  return supportsAtomicBatch(await getCapabilities(wagmiConfig, { account: account.address as Address, chainId: account.chainId as never }))
}

let probe: Probe = connectedWalletBatches
let batches = false
const listeners = new Set<() => void>()

export function atomicBatching(): boolean {
  return batches
}

export function subscribeAtomicBatching(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Asks the connected wallet again; false when it cannot answer. */
export async function refreshAtomicBatching(): Promise<boolean> {
  let next = false
  try {
    next = await probe()
  } catch {
    next = false
  }
  if (next !== batches) {
    batches = next
    for (const listener of listeners) listener()
  }
  return next
}

/** Replaces how the connected wallet is asked (tests); `undefined` restores the wallet's own answer. */
export function setAtomicBatchProbe(next: Probe | undefined) {
  probe = next ?? connectedWalletBatches
}
