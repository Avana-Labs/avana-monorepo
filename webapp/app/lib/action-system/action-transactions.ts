import type { Hex, PublicClient } from "viem"
import { chainProgress, subscribeChainProgress } from "@/app/lib/routers/wallet-steps"
import { rememberPaidTip } from "./network-cost"

/** Every transaction hash the action in flight has sent, approvals included, in the order they were sent. */
let hashes: readonly string[] = []
const listeners = new Set<() => void>()

function publish(next: readonly string[]) {
  hashes = next
  for (const listener of [...listeners]) listener()
}

subscribeChainProgress(() => {
  const progress = chainProgress()
  // A reset clears the progress to nothing: a new action starts.
  if (Object.keys(progress).length === 0) {
    if (hashes.length > 0) publish([])
    return
  }
  const hash = progress.hash
  if (hash && !hashes.some((known) => known.toLowerCase() === hash.toLowerCase())) publish([...hashes, hash])
})

export function actionTransactionHashes(): readonly string[] {
  return hashes
}

export function subscribeActionTransactions(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The hashes whose fees make up the action that ended in `hash`: every one it sent when `hash` is among them, else `hash` alone. */
export function actionHashesEndingWith(hash: string, sent: readonly string[] = hashes): string[] {
  const known = sent.some((one) => one.toLowerCase() === hash.toLowerCase())
  return known ? [...sent] : [hash]
}

type FeeClient = Pick<PublicClient, "getTransactionReceipt" | "getBlock">

/**
 * What the network charged for the action that ended in `hash`, in ETH: gas used times the price paid, summed over
 * each of its transactions (approvals included). An approval whose receipt cannot be read counts 0; without the final
 * receipt it is 0, and the receipt shows the estimate. Also records the tip the wallet paid, for the next estimate.
 */
export async function actionPaidEth(client: FeeClient, chainId: number, hash: string, sent: readonly string[] = hashes): Promise<number> {
  const all = actionHashesEndingWith(hash, sent)
  const fees = await Promise.all(
    all.map(async (one) => {
      const isFinal = one.toLowerCase() === hash.toLowerCase()
      try {
        const receipt = await client.getTransactionReceipt({ hash: one as Hex })
        if (isFinal) {
          void client
            .getBlock({ blockNumber: receipt.blockNumber })
            .then((block) => rememberPaidTip(chainId, receipt.effectiveGasPrice, block.baseFeePerGas))
            .catch(() => undefined)
        }
        return receipt.gasUsed * receipt.effectiveGasPrice
      } catch {
        return isFinal ? null : 0n
      }
    }),
  )
  if (fees.includes(null)) return 0
  return Number(fees.reduce<bigint>((sum, fee) => sum + (fee ?? 0n), 0n)) / 1e18
}
