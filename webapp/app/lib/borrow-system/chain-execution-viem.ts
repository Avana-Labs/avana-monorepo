import type { Account, Chain, PublicClient, Transport, WalletClient } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { sendCallMode, type BatchKind, type CallMode } from "@/app/lib/routers/atomic-batch"
import type { CallQueue, RouterChain, RouterWallet } from "@/app/lib/routers/pull"
import { holdSend, releaseSend } from "@/app/lib/routers/held-send"
import { StillPendingError } from "@/app/lib/routers/send-messages"
import { chainProgress, reportChainProgress, trackWalletRequest } from "@/app/lib/routers/wallet-steps"

/** How long a send waits for the wallet's own pending transactions, and how often it looks (Sepolia blocks are 12 s). */
const PENDING_SETTLE_MS = 45_000
const PENDING_POLL_MS = 2_000

/** How long one look at a sent transaction or batch lasts before the next (Sepolia blocks are 12 s). */
const LOOK_MS = 300_000

/** How long the card follows a send before it says still pending, never failed: a transaction or a batch. */
export const SEND_WAIT_MS = 900_000

const isTimeout = (error: unknown, name: string) => error instanceof Error && error.name === name

/** A router call's chain over a viem public client: reads, `eth_call` simulation and receipts. */
export function viemRouterChain(client: PublicClient): RouterChain {
  return {
    readContract: (args) => client.readContract(args as Parameters<PublicClient["readContract"]>[0]),
    latestBlockTimestamp: async () => (await client.getBlock({ blockTag: "latest" })).timestamp,
    async call({ account, to, data, value }) {
      try {
        const response = await client.call({ account, to, data, ...(value ? { value } : {}) })
        return { ok: true, data: response.data ?? "0x" }
      } catch (error) {
        return { ok: false, error }
      }
    },
    async simulateCalls({ account, calls }) {
      try {
        const { results } = await client.simulateCalls({
          account,
          calls: calls.map(({ to, data, value }) => ({ to, data, ...(value ? { value } : {}) })),
        })
        const failed = results.find((r) => r.status === "failure")
        if (failed) return { ok: false, error: failed.error }
        return {
          ok: true,
          data: results.at(-1)?.data ?? "0x",
          gasUsed: results.reduce((sum, r) => sum + (r.gasUsed ?? 0n), 0n),
          gasUsedByCall: results.map((r) => r.gasUsed ?? 0n),
        }
      } catch {
        // No `eth_simulateV1` on this node.
        return null
      }
    },
    async settlePending(account) {
      const until = Date.now() + PENDING_SETTLE_MS
      try {
        while (Date.now() < until) {
          const [mined, sent] = await Promise.all([
            client.getTransactionCount({ address: account, blockTag: "latest" }),
            client.getTransactionCount({ address: account, blockTag: "pending" }),
          ])
          if (sent <= mined) return
          await new Promise((resolve) => setTimeout(resolve, PENDING_POLL_MS))
        }
      } catch {
        // A node that cannot count pending transactions: the simulation runs on the latest state, as before.
      }
    },
    async estimateGas({ account, to, data, value }) {
      try {
        return await client.estimateGas({ account, to, data, ...(value ? { value } : {}) })
      } catch {
        return null
      }
    },
    async waitForReceipt(hash) {
      const chainId = client.chain?.id
      const until = Date.now() + SEND_WAIT_MS
      let holding = false
      try {
        for (;;) {
          const left = until - Date.now()
          if (left <= 0 && !holding) {
            // Past the long wait it can still land: a page that follows it holds it, anything else says still pending.
            if (!holdSend({ hash, ...(chainId ? { chainId } : {}) })) throw new StillPendingError(hash)
            holding = true
          }
          try {
            const receipt = await client.waitForTransactionReceipt({ hash, timeout: holding ? LOOK_MS : Math.min(LOOK_MS, left) })
            // The processing stage narrates the block it landed in.
            if (chainProgress().hash?.toLowerCase() === hash.toLowerCase()) reportChainProgress({ block: receipt.blockNumber })
            return { status: receipt.status, logs: receipt.logs, blockNumber: receipt.blockNumber }
          } catch (error) {
            if (!isTimeout(error, "WaitForTransactionReceiptTimeoutError")) throw error
          }
        }
      } finally {
        if (holding) releaseSend()
      }
    },
  }
}

/** What sending reads from one of the app's chains, over its shared read client; null without an RPC. */
export function viemBorrowChain(chainId: number): RouterChain | null {
  const client = chainPublicClient(chainId)
  return client ? viemRouterChain(client) : null
}

/**
 * The hash of `account`'s transaction waiting in the next block, or null. A batch (`wallet_sendCalls`) answers with
 * an id, and the wallet gives its hash only once it is mined, so the pending view looks for it on the chain instead.
 */
export async function pendingHashOf(client: Pick<PublicClient, "getBlock"> | null, account: string): Promise<`0x${string}` | null> {
  if (!client) return null
  try {
    const block = await client.getBlock({ blockTag: "pending", includeTransactions: true })
    const mine = block.transactions.findLast((tx) => typeof tx !== "string" && tx.from.toLowerCase() === account.toLowerCase())
    return mine && typeof mine !== "string" ? mine.hash : null
  } catch {
    return null
  }
}

/** When the pending view looks for a sent batch's hash (ms after the wallet answered). */
const PENDING_HASH_LOOKS_MS = [1_500, 6_000]

/** Shows a sent batch's hash on the pending view as soon as the chain lists it; a no-op once the hash is known. */
function showPendingHash(chainId: number, account: string) {
  const sentAt = chainProgress().sentAt
  for (const after of PENDING_HASH_LOOKS_MS)
    setTimeout(() => {
      const now = chainProgress()
      if (now.hash || now.sentAt !== sentAt) return
      void pendingHashOf(chainPublicClient(chainId), account).then((hash) => {
        const then = chainProgress()
        if (hash && !then.hash && then.sentAt === sentAt) reportChainProgress({ hash, chainId })
      })
    }, after)
}


/** A call queue over a viem wallet client: `wallet_sendCalls` with `forceAtomic`, followed with `wallet_getCallsStatus`. */
function viemCallQueue(client: WalletClient<Transport, Chain, Account>, mode: CallMode): CallQueue {
  if (mode === "sequential") return { mode, queued: [], after: [] }
  // The hash on the pending view before this batch was sent: a later one is the batch's.
  let shownBefore: string | undefined
  return {
    mode,
    queued: [],
    after: [],
    async sendCalls(calls) {
      const { id } = await trackWalletRequest(
        client.sendCalls({
          account: client.account,
          chain: client.chain,
          forceAtomic: true,
          calls: calls.map(({ to, data, value }) => ({ to, data, ...(value ? { value } : {}) })),
        }),
      )
      shownBefore = chainProgress().hash
      reportChainProgress({ sentAt: Date.now(), chainId: client.chain.id })
      showPendingHash(client.chain.id, client.account.address)
      return id
    },
    async waitForCalls(id, onPending) {
      const chainId = client.chain.id
      const until = Date.now() + SEND_WAIT_MS
      let holding = false
      let known: `0x${string}` | undefined
      // The hash the pending view found, or the chain's pending block's: Activity follows it from there.
      const sentHash = async () => {
        const shown = chainProgress().hash as `0x${string}` | undefined
        return (shown && shown !== shownBefore ? shown : await pendingHashOf(chainPublicClient(chainId), client.account.address)) ?? undefined
      }
      try {
        for (;;) {
          const left = until - Date.now()
          if (left <= 0) {
            const hash = known ?? (await sentHash())
            if (!holding) {
              // A page that follows it holds it and keeps asking the wallet; anything else says still pending.
              if (!holdSend({ chainId, batchId: id, ...(hash ? { hash } : {}) })) throw new StillPendingError(hash)
              holding = true
            } else if (hash && !known) holdSend({ hash })
            if (hash && !known) onPending?.(hash)
            known = hash
          }
          try {
            const { status, receipts } = await client.waitForCallsStatus({ id, timeout: holding ? LOOK_MS : Math.min(LOOK_MS, left) })
            const last = receipts?.at(-1)
            if (last) reportChainProgress({ hash: last.transactionHash, block: last.blockNumber, chainId })
            return { status: status === "success" ? "success" : "reverted", hashes: (receipts ?? []).map((r) => r.transactionHash) }
          } catch (error) {
            // Still pending after a long wait (a crowded network): it can still land, so the watch goes on.
            if (!isTimeout(error, "WaitForCallsStatusTimeoutError")) throw error
          }
        }
      } finally {
        if (holding) releaseSend()
      }
    },
  }
}

/**
 * A router call's wallet over a viem wallet client: one transaction per action, and its EIP-712 signatures. With a
 * call `mode` it also queues the action's setup as calls (no signature) and sends them with the router call: one
 * atomic `wallet_sendCalls` batch, or one transaction after another.
 */
export function viemRouterWallet(client: WalletClient<Transport, Chain, Account>, chainId = client.chain.id, mode?: CallMode | null): RouterWallet {
  return {
    ...(mode ? { batch: viemCallQueue(client, mode) } : {}),
    account: client.account.address,
    chainId,
    sendTransaction: async ({ to, data, value, gas }) => {
      const hash = await trackWalletRequest(
        client.sendTransaction({ account: client.account, chain: client.chain, to, data, ...(value ? { value } : {}), ...(gas ? { gas } : {}) }),
      )
      // The processing stage shows the hash and counts the seconds to its block.
      reportChainProgress({ hash, chainId })
      return hash
    },
    signTypedData: (request) =>
      trackWalletRequest(client.signTypedData({ account: client.account, ...request } as Parameters<typeof client.signTypedData>[0])),
  }
}

/**
 * The connected wallet on `chainId`, or null when none is connected there. With `calls`, a wallet that batches (or
 * Uniswap Extension, one call at a time) sends the action's setup as calls with the router call (`sendCallMode` of
 * that kind of batch, as its review planned it); any other wallet, and any wallet without `calls`, signs it.
 */
export async function connectedBorrowWallet(chainId: number, options: { calls?: BatchKind } = {}): Promise<RouterWallet | null> {
  try {
    const [{ getAccount, getWalletClient, reconnect, watchAccount }, { wagmiConfig }] = await Promise.all([import("wagmi/actions"), import("@/app/lib/web3/web3-provider")])
    // A full-page action can be ready before the lazy wallet runtime restores its connector.
    // Reconnection checks existing authorization and leaves signing to the explicit submit.
    if (getAccount(wagmiConfig).status === "disconnected") await reconnect(wagmiConfig)
    const status = getAccount(wagmiConfig).status
    if (status === "connecting" || status === "reconnecting") {
      await new Promise<void>((resolve) => {
        const unsubscribe = watchAccount(wagmiConfig, {
          onChange(account) {
            if (account.status === "connecting" || account.status === "reconnecting") return
            clearTimeout(timeout)
            unsubscribe()
            resolve()
          },
        })
        const timeout = setTimeout(() => {
          unsubscribe()
          resolve()
        }, 10_000)
      })
    }
    const client = (await getWalletClient(wagmiConfig, { chainId: chainId as never })) as WalletClient<Transport, Chain, Account>
    // A fresh wallet per action, so its call queue starts empty; it sends the way its review planned.
    const mode = options.calls ? await sendCallMode(chainId, options.calls) : null
    return viemRouterWallet(client, chainId, mode)
  } catch {
    // No wallet connected, or not on this chain.
    return null
  }
}
