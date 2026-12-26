import { TransactionNotFoundError, type Account, type Address, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { sendCallMode, type BatchKind, type CallMode } from "@/app/lib/routers/atomic-batch"
import type { CallQueue, RouterChain, RouterWallet } from "@/app/lib/routers/pull"
import { beginSend, endSend, holdSend, updateSend } from "@/app/lib/routers/held-send"
import { SendCancelledError, SendNotFoundError, StillPendingError } from "@/app/lib/routers/send-messages"
import { chainProgress, reportChainProgress, trackWalletRequest } from "@/app/lib/routers/wallet-steps"

/** How long a send waits for the wallet's own pending transactions, and how often it looks (Sepolia blocks are 12 s). */
const PENDING_SETTLE_MS = 45_000
const PENDING_POLL_MS = 2_000

/** How long one look at a sent transaction or batch lasts before the next (Sepolia blocks are 12 s). */
const LOOK_MS = 300_000

/** How long the card follows a send before it says still pending, never failed: a transaction or a batch. */
export const SEND_WAIT_MS = 900_000

/** After a read that failed (a rate limit, a dropped connection, a sleeping laptop): the first pause, and the longest. */
const READ_RETRY_MS = 3_000
const READ_RETRY_MAX_MS = 30_000

/** How often a waiting send is checked against its account's nonce, and how long it may be unknown with its nonce free. */
const FATE_LOOK_MS = 30_000
const DROP_GRACE_MS = 120_000

const isTimeout = (error: unknown, name: string) => error instanceof Error && error.name === name

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const sameHash = (a: string | undefined, b: string | undefined) => Boolean(a && b && a.toLowerCase() === b.toLowerCase())

/** The account each hash this tab sent came from, so its wait can check the account's nonce. */
const senders = new Map<string, Address>()

/** An EIP-5792 wallet that no longer knows the batch: asking again will not help. */
function isUnknownBundle(error: unknown): boolean {
  for (let e: unknown = error; e instanceof Error; e = (e as { cause?: unknown }).cause)
    if ((e as { code?: number }).code === 5730 || e.name === "UnknownBundleIdError") return true
  return false
}

type FateReads = Pick<PublicClient, "getTransaction" | "getTransactionCount" | "getTransactionReceipt">

/**
 * What became of a sent transaction that has no receipt yet: "replaced" once its account's nonce passed it (another
 * transaction took its place), "missing" once the node no longer knows it and its nonce stayed free a while.
 */
export function sendFate(client: Partial<FateReads>, hash: Hex, account?: Address) {
  let sent: { from: Address; nonce: number; to: Address | null; input: Hex; value: bigint } | undefined
  let missingSince: number | undefined
  let lookedAt = -Infinity
  const find = async () => {
    try {
      return await client.getTransaction!({ hash })
    } catch (error) {
      if (error instanceof TransactionNotFoundError) return null
      throw error
    }
  }
  const landed = () => client.getTransactionReceipt!({ hash }).then(() => true, () => false)
  return {
    /** The sender and nonce, once the node listed it: a replacement is matched by them after the node drops it. */
    sent: () => sent,
    async check(): Promise<"replaced" | "missing" | null> {
      if (!client.getTransaction || !client.getTransactionCount || !client.getTransactionReceipt) return null
      if (Date.now() - lookedAt < FATE_LOOK_MS) return null
      lookedAt = Date.now()
      try {
        const tx = await find()
        if (tx?.blockNumber) return null
        if (tx) sent = { from: tx.from, nonce: tx.nonce, to: tx.to, input: tx.input, value: tx.value }
        const address = sent?.from ?? account
        if (!address) return null
        const [latest, pending] = await Promise.all([
          client.getTransactionCount({ address, blockTag: "latest" }),
          client.getTransactionCount({ address, blockTag: "pending" }),
        ])
        if (sent && latest > sent.nonce) return (await landed()) ? null : "replaced"
        const free = sent ? pending <= sent.nonce : pending <= latest
        if (tx || !free) {
          missingSince = undefined
          return null
        }
        if (await landed()) return null
        missingSince ??= Date.now()
        return Date.now() - missingSince >= DROP_GRACE_MS ? "missing" : null
      } catch {
        // A read that failed: the next look asks again.
        return null
      }
    },
  }
}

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
      const account = senders.get(hash.toLowerCase())
      const ticket = beginSend({ hash, ...(chainId ? { chainId } : {}), ...(account ? { account } : {}) })
      const fate = sendFate(client, hash, account)
      let holding = false
      let pause = READ_RETRY_MS
      let from = account
      try {
        for (;;) {
          const left = until - Date.now()
          if (left <= 0 && !holding) {
            // Past the long wait it can still land: a page that follows it holds it, anything else says still pending.
            if (!holdSend(ticket)) throw new StillPendingError(hash)
            holding = true
          }
          const replacedBy: { reason?: string } = {}
          try {
            const sent = fate.sent()
            const receipt = await client.waitForTransactionReceipt({
              hash,
              timeout: holding ? LOOK_MS : Math.min(LOOK_MS, left),
              onReplaced: (replacement) => (replacedBy.reason = replacement.reason),
              ...(sent ? { replacement: sent } : {}),
            })
            const landed = receipt.transactionHash ?? hash
            // A cancel or another transaction in its place lands on its nonce: never this send's success.
            if (replacedBy.reason ? replacedBy.reason !== "repriced" : !sameHash(landed, hash)) throw new SendCancelledError()
            // The processing stage narrates the block it landed in.
            if (sameHash(chainProgress().hash, hash)) reportChainProgress({ hash: landed, block: receipt.blockNumber })
            return { status: receipt.status, logs: receipt.logs, blockNumber: receipt.blockNumber, ...(sameHash(landed, hash) ? {} : { hash: landed }) }
          } catch (error) {
            if (error instanceof SendCancelledError) throw error
            if (!isTimeout(error, "WaitForTransactionReceiptTimeoutError")) {
              // A read that failed is no answer: it is asked again, the send still waiting.
              await sleep(pause)
              pause = Math.min(pause * 2, READ_RETRY_MAX_MS)
            } else pause = READ_RETRY_MS
          }
          const ended = await fate.check()
          if (!from && fate.sent()) {
            from = fate.sent()!.from
            updateSend(ticket, { account: from })
          }
          if (ended === "replaced") throw new SendCancelledError()
          if (ended === "missing") throw new SendNotFoundError()
        }
      } finally {
        endSend(ticket)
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
      const account = client.account.address
      const until = Date.now() + SEND_WAIT_MS
      const ticket = beginSend({ chainId, batchId: id, account })
      let holding = false
      let known: `0x${string}` | undefined
      let fate: ReturnType<typeof sendFate> | undefined
      let pause = READ_RETRY_MS
      // The hash the pending view found, or the chain's pending block's: Activity follows it from there.
      const sentHash = async () => {
        const shown = chainProgress().hash as `0x${string}` | undefined
        return (shown && shown !== shownBefore ? shown : await pendingHashOf(chainPublicClient(chainId), account)) ?? undefined
      }
      try {
        for (;;) {
          const left = until - Date.now()
          if (left <= 0) {
            const hash = known ?? (await sentHash())
            if (!holding) {
              // A page that follows it holds it and keeps asking the wallet; anything else says still pending.
              if (!holdSend(ticket, hash ? { hash } : {})) throw new StillPendingError(hash)
              holding = true
            } else if (hash && !known) updateSend(ticket, { hash })
            if (hash && !known) {
              onPending?.(hash)
              const reads = chainPublicClient(chainId)
              if (reads) fate = sendFate(reads, hash, account)
            }
            known = hash
          }
          try {
            const { status, receipts } = await client.waitForCallsStatus({ id, timeout: holding ? LOOK_MS : Math.min(LOOK_MS, left) })
            const last = receipts?.at(-1)
            const hashes = (receipts ?? []).map((r) => r.transactionHash)
            if ((status !== "success" || (known && !hashes.some((one) => sameHash(one, known)))) && (await batchCancelled(chainId, known, last?.transactionHash)))
              throw new SendCancelledError()
            if (last) reportChainProgress({ hash: last.transactionHash, block: last.blockNumber, chainId })
            return { status: status === "success" ? "success" : "reverted", hashes }
          } catch (error) {
            if (error instanceof SendCancelledError || isUnknownBundle(error)) throw error
            // Still pending after a long wait (a crowded network): it can still land, so the watch goes on. A read
            // that failed (a locked wallet, a dropped connection) is asked again.
            if (!isTimeout(error, "WaitForCallsStatusTimeoutError")) {
              await sleep(pause)
              pause = Math.min(pause * 2, READ_RETRY_MAX_MS)
            } else pause = READ_RETRY_MS
          }
          const ended = await fate?.check()
          if (ended === "replaced") throw new SendCancelledError()
          if (ended === "missing") throw new SendNotFoundError()
        }
      } finally {
        endSend(ticket)
      }
    },
  }
}

/**
 * Whether a batch the wallet reports landed as a cancel, or as another transaction in place of the one the chain
 * listed for it (a speed-up keeps its calls and is no cancel).
 */
async function batchCancelled(chainId: number, listed: Hex | undefined, landed: Hex | undefined): Promise<boolean> {
  const reads = chainPublicClient(chainId)
  if (!reads || !landed) return false
  try {
    const tx = await reads.getTransaction({ hash: landed })
    if (sameHash(tx.to ?? undefined, tx.from) && tx.value === 0n && tx.input === "0x") return true
    if (!listed || sameHash(listed, landed)) return false
    const before = await reads.getTransaction({ hash: listed }).catch(() => null)
    return Boolean(before && before.nonce === tx.nonce && (!sameHash(before.to ?? undefined, tx.to ?? undefined) || before.input !== tx.input))
  } catch {
    return false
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
      senders.set(hash.toLowerCase(), client.account.address)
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
