"use client"

import { useEffect, useState } from "react"
import { TransactionNotFoundError, type Address, type Hex, type PublicClient } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { everyWhileVisible } from "@/app/lib/chain/visible-interval"
import type { ChainReceiptFacts } from "./chain-receipt-view"
import { decodeReceiptAction, type ReceiptActionKind, type TrustedContracts } from "./decode-action"
import { resolveAction, type ResolvedAction } from "./resolve-action"

/** A transaction hash a chain can have mined. */
const MINED_HASH = /^0x[0-9a-fA-F]{64}$/
/** Seconds between reads while the page is visible: a pending transaction turns into its receipt within one. */
export const RECEIPT_POLL_MS = 6_000
/** How long the first read may take before the page says the network is not answering; the reads go on after it. */
export const RECEIPT_TIMEOUT_MS = 10_000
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
  /** The network answered that it has no such transaction. */
  | { phase: "not-found" }
  /** The network has not answered the first read in time. */
  | { phase: "timeout" }
  /** The first read failed. */
  | { phase: "error" }
  | ({ phase: "found" } & ChainReceiptRead)

export type ReceiptClient = Pick<
  PublicClient,
  "getTransaction" | "getTransactionReceipt" | "getBlock" | "getBlockNumber" | "readContract"
>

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
    resolveAction(decodeReceiptAction({ tx: call, logs: receipt.logs, trusted, viewer }), client),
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
 * transaction becomes its receipt as soon as it is mined, and a mined one counts its confirmations. A hash the network
 * does not know shows as not found at once, and a network that does not answer shows as timed out; the reads go on in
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
    let minedAt: bigint | null = null
    setState({ phase: "loading" })
    // A node that never answers would leave the skeleton up for good: after a while the page says so instead.
    const timeout = setTimeout(() => {
      if (!cancelled) setState((previous) => (previous.phase === "loading" ? { phase: "timeout" } : previous))
    }, RECEIPT_TIMEOUT_MS)

    const tick = async () => {
      if (busy || cancelled) return
      busy = true
      try {
        if (minedAt !== null) {
          // Mined: only the confirmations change from here.
          const head = await client.getBlockNumber()
          const block = minedAt
          if (!cancelled) {
            setState((previous) =>
              previous.phase === "found"
                ? { ...previous, facts: { ...previous.facts, confirmations: Number(head - block + 1n) } }
                : previous,
            )
          }
          return
        }
        const read = await readChainReceipt(client, hash as Hex, trusted, viewer)
        if (cancelled) return
        if (!read) {
          // The network has no such transaction. A pending one already on screen keeps showing until it has missed a
          // few reads in a row.
          misses += 1
          const gone = misses >= MISSES_BEFORE_DROPPED
          setState((previous) =>
            previous.phase === "not-found" || (previous.phase === "found" && !gone) ? previous : { phase: "not-found" },
          )
          return
        }
        misses = 0
        if (read.facts.status !== "pending") minedAt = read.facts.blockNumber
        setState({ phase: "found", ...read })
      } catch {
        // A failed read keeps what is on screen; only a first read that fails shows the error.
        if (!cancelled) setState((previous) => (previous.phase === "loading" ? { phase: "error" } : previous))
      } finally {
        busy = false
      }
    }

    void tick()
    const stop = everyWhileVisible(() => void tick(), RECEIPT_POLL_MS)
    return () => {
      cancelled = true
      clearTimeout(timeout)
      stop()
    }
    // `trusted` is read through `trustKey`, so an equal list from a new render does not restart the reads.
  }, [hash, chainId, trustKey, viewer])

  return state
}
