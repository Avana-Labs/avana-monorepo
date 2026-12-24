"use client"

import { useEffect, useState } from "react"
import { avanaBorrowRouterAbi } from "@avana/protocol/abis"
import { TransactionNotFoundError, type Address, type Hex, type Log, type PublicClient } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"
import type { ChainReceiptFacts } from "./chain-receipt-view"
import {
  ADAPTER_ACTION_TOPICS,
  decodeReceiptAction,
  type ReceiptActionKind,
  type TrustedContracts,
} from "./decode-action"
import { resolveAction, type ResolvedAction } from "./resolve-action"

/** A transaction hash a chain can have mined. */
const MINED_HASH = /^0x[0-9a-fA-F]{64}$/
/** Seconds between reads while the page is visible: a pending transaction turns into its receipt within one. */
export const RECEIPT_POLL_MS = 6_000
/** How long the first read may take before the page says the network is not answering; the reads go on after it. */
export const RECEIPT_TIMEOUT_MS = 10_000
/**
 * Before `RECEIPT_TIMEOUT_MS` passes, a failed read is tried again this soon instead of at the next poll: Sepolia's RPC
 * answered HTTP 200 yet a first read failed on 3 of 6 opens, and the page read "Can't load" for 4–30 s before the
 * receipt (23 Dec QA).
 */
export const RECEIPT_RETRY_MS = 2_000
/**
 * Reads in a row that miss a pending transaction already on screen before the page calls it gone (dropped or
 * replaced). One miss is not enough: a node behind a load balancer may not have seen it yet.
 */
const MISSES_BEFORE_DROPPED = 5

export type ChainReceiptRead = {
  facts: ChainReceiptFacts
  action: ResolvedAction | null
  /** While pending: the action the calldata names, for the title. */
  pendingKind?: ReceiptActionKind
}

export type ChainReceiptState =
  | { phase: "loading" }
  /** No RPC for the network in this build. */
  | { phase: "unavailable" }
  /** The network still had no such transaction when `RECEIPT_TIMEOUT_MS` passed. */
  | { phase: "not-found" }
  /** The network has not answered the first read in time. */
  | { phase: "timeout" }
  /** Every read failed until `RECEIPT_TIMEOUT_MS` passed. */
  | { phase: "error" }
  | ({ phase: "found" } & ChainReceiptRead)

export type ReceiptClient = Pick<
  PublicClient,
  "getTransaction" | "getTransactionReceipt" | "getBlock" | "getBlockNumber" | "readContract"
>

/** `IAvanaRouter.TargetKind.Adapter`: an AaveAdapter whose `ROUTER` is the borrow router. */
const TARGET_KIND_ADAPTER = 1

/**
 * `trusted` with the AaveAdapters among the receipt's emitters that a router lists (`targetKind` Adapter), and the
 * routers' fee recipient: a wallet batch that called the adapter itself (a pledge, a removal) has no router event,
 * and its receipt reads the adapter's. Only a router's own registry makes an emitter an adapter, so a contract that
 * copies the adapter's events stays a plain transaction. A read that fails keeps `trusted` as it was.
 */
export async function withListedAdapters(
  client: Pick<PublicClient, "readContract">,
  logs: readonly Pick<Log, "address" | "topics">[],
  trusted: TrustedContracts,
): Promise<TrustedContracts> {
  if (trusted.routers.length === 0) return trusted
  const candidates = [
    ...new Set(
      logs.flatMap((log) =>
        log.topics[0] && ADAPTER_ACTION_TOPICS.has(log.topics[0].toLowerCase()) ? [log.address.toLowerCase() as Address] : [],
      ),
    ),
  ]
  if (candidates.length === 0) return trusted
  let adapters: Address[]
  try {
    const listed = await Promise.all(
      candidates.map(async (candidate) => {
        const kinds = await Promise.all(
          trusted.routers.map((router) =>
            client.readContract({ address: router, abi: avanaBorrowRouterAbi, functionName: "targetKind", args: [candidate] }),
          ),
        )
        return kinds.some((kind) => Number(kind) === TARGET_KIND_ADAPTER)
      }),
    )
    adapters = candidates.filter((_, index) => listed[index])
  } catch {
    return trusted
  }
  let feeRecipients: Address[] = []
  if (adapters.length > 0) {
    try {
      feeRecipients = [
        ...new Set(
          (
            await Promise.all(
              trusted.routers.map((router) =>
                client.readContract({ address: router, abi: avanaBorrowRouterAbi, functionName: "feeRecipient" }),
              ),
            )
          ).map((recipient) => (recipient as Address).toLowerCase() as Address),
        ),
      ]
    } catch {
      // The fee then shows only where a router's `FeePaid` names it.
    }
  }
  return { ...trusted, adapters, feeRecipients }
}

/** One read of the transaction and, once mined, its receipt, block and action. Null when the node does not know it. */
export async function readChainReceipt(
  client: ReceiptClient,
  hash: Hex,
  trusted: TrustedContracts,
  viewer: Address | null,
): Promise<ChainReceiptRead | null> {
  let tx: Awaited<ReturnType<ReceiptClient["getTransaction"]>>
  try {
    tx = await client.getTransaction({ hash })
  } catch (error) {
    if (error instanceof TransactionNotFoundError) return null
    throw error
  }
  const call = { from: tx.from, to: tx.to ?? null, input: tx.input }
  if (tx.blockNumber === null) {
    return {
      facts: {
        hash,
        status: "pending",
        from: tx.from,
        to: call.to,
        blockNumber: null,
        timestampMs: null,
        confirmations: null,
        gasUsed: null,
        feeWei: null,
      },
      action: null,
      pendingKind: decodeReceiptAction({ tx: call, logs: [], trusted, viewer }).kind,
    }
  }
  const [receipt, head] = await Promise.all([client.getTransactionReceipt({ hash }), client.getBlockNumber()])
  const [block, action] = await Promise.all([
    client.getBlock({ blockNumber: receipt.blockNumber }),
    withListedAdapters(client, receipt.logs, trusted).then((checked) =>
      resolveAction(decodeReceiptAction({ tx: call, logs: receipt.logs, trusted: checked, viewer }), client),
    ),
  ])
  return {
    facts: {
      hash,
      status: receipt.status === "success" ? "success" : "reverted",
      from: tx.from,
      to: call.to,
      blockNumber: receipt.blockNumber,
      timestampMs: Number(block.timestamp) * 1000,
      confirmations: Number(head - receipt.blockNumber + 1n),
      gasUsed: receipt.gasUsed,
      feeWei: receipt.gasUsed * receipt.effectiveGasPrice,
    },
    action,
  }
}

/**
 * The receipt of `hash` on `chainId`, read from the network's RPC and kept live while the page is visible: a pending
 * transaction becomes its receipt as soon as it is mined, and the reads stop once it is. A hash the network
 * does not know shows as not found once the wait is over (a node may not have seen it yet), and a network that does not answer shows as timed out; the reads go on in
 * both, so a transaction that reaches the node later still replaces them.
 */
export function useChainReceipt(
  hash: string,
  chainId: number | null,
  trusted: TrustedContracts,
  viewer: Address | null,
): ChainReceiptState {
  const [state, setState] = useState<ChainReceiptState>({ phase: "loading" })
  // The trusted lists arrive from Convex after the first render; a change reads the receipt again with them.
  const trustKey = `${trusted.routers.join(",")}|${(trusted.stakeTokens ?? []).join(",")}`

  useEffect(() => {
    if (!MINED_HASH.test(hash)) {
      setState({ phase: "not-found" })
      return
    }
    const client = chainId === null ? null : chainPublicClient(chainId)
    if (!client) {
      setState({ phase: "unavailable" })
      return
    }
    let cancelled = false
    let busy = false
    let misses = 0
    // Whether the last read failed, and whether the timeout has passed: a failed read shows "Can't load" only then.
    let failed = false
    // Whether the last read answered that the network has no such transaction.
    let missed = false
    let timedOut = false
    let retry: ReturnType<typeof setTimeout> | undefined
    setState({ phase: "loading" })
    // A node that never answers would leave the skeleton up for good: after a while the page says so instead.
    const timeout = setTimeout(() => {
      timedOut = true
      if (!cancelled) {
        setState((previous) => (previous.phase === "loading" ? { phase: failed ? "error" : missed ? "not-found" : "timeout" } : previous))
      }
    }, RECEIPT_TIMEOUT_MS)

    const retrySoon = () => {
      clearTimeout(retry)
      retry = setTimeout(() => void tick(), RECEIPT_RETRY_MS)
    }

    const tick = async () => {
      if (busy || cancelled || stopped) return
      busy = true
      try {
        const read = await readChainReceipt(client, hash as Hex, trusted, viewer)
        if (cancelled) return
        if (!read) {
          // The network has no such transaction. A pending one already on screen keeps showing until it has missed a
          // few reads in a row.
          misses += 1
          failed = false
          missed = true
          const gone = misses >= MISSES_BEFORE_DROPPED
          setState((previous) => {
            if (previous.phase === "not-found") return previous
            if (previous.phase === "found") return gone ? { phase: "not-found" } : previous
            // Before the timeout the skeleton stays: a node may not have seen the transaction yet.
            return timedOut ? { phase: "not-found" } : previous
          })
          if (!timedOut) retrySoon()
          return
        }
        misses = 0
        failed = false
        missed = false
        setState({ phase: "found", ...read })
        // COST: a mined transaction is final for this page (it shows no confirmation count), so the reads stop: a
        // receipt left open in a tab read the chain head every 6 s for as long as it stayed open.
        if (read.facts.status !== "pending") stop()
      } catch {
        // A failed read keeps what is on screen. Before the timeout the skeleton stays and the read is tried again
        // soon; once the timeout has passed with no receipt, the page says it can't load (the reads go on).
        failed = true
        missed = false
        if (cancelled) return
        if (timedOut) {
          setState((previous) => (previous.phase === "loading" || previous.phase === "timeout" ? { phase: "error" } : previous))
        } else {
          retrySoon()
        }
      } finally {
        busy = false
      }
    }

    let stopped = false
    let stopTimer = () => undefined as void
    const stop = () => {
      stopped = true
      stopTimer()
    }
    void tick()
    if (!stopped) stopTimer = everyWhileVisible(() => void tick(), RECEIPT_POLL_MS)
    return () => {
      cancelled = true
      clearTimeout(timeout)
      clearTimeout(retry)
      stop()
    }
    // `trusted` is read through `trustKey`, so an equal list from a new render does not restart the reads.
  }, [hash, chainId, trustKey, viewer])

  return state
}
