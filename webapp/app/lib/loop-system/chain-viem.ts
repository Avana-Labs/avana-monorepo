import { zeroAddress, type PublicClient } from "viem"
import { viemBatchChain } from "@/app/lib/fees/fee-batch-viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import { connectedBorrowWallet } from "@/app/lib/borrow-system/chain-execution-viem"
import type { LoopChain, LoopWallet } from "./chain"

/** What the Loop executor reads from one of the app's chains, over its shared read client; null without an RPC. */
export function viemLoopChain(chainId: number): LoopChain | null {
  const client = chainPublicClient(chainId)
  if (!client) return null
  return {
    readContract: (args) => client.readContract(args as Parameters<PublicClient["readContract"]>[0]),
    latestBlockTimestamp: async () => (await client.getBlock({ blockTag: "latest" })).timestamp,
    async call({ account, to, data }) {
      try {
        const response = await client.call({ account, to, data })
        return { ok: true, data: response.data ?? "0x" }
      } catch (error) {
        return { ok: false, error }
      }
    },
    // The fee leg's batch simulation; the recipient is read from the wallet's references instead.
    batch: () => viemBatchChain(client, zeroAddress),
    async waitForReceipt(hash) {
      const receipt = await client.waitForTransactionReceipt({ hash })
      return { status: receipt.status, logs: receipt.logs }
    },
  }
}

/** The connected wallet on `chainId`, or null when none is connected there. */
export async function connectedLoopWallet(chainId: number): Promise<LoopWallet | null> {
  // The borrow wallet carries EIP-5792 batches, so the fee leg goes in one batch with the call.
  return connectedBorrowWallet(chainId)
}
