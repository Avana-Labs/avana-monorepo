import { connectedBorrowWallet, viemBorrowChain } from "@/app/lib/borrow-system/chain-execution-viem"
import type { LoopChain, LoopWallet } from "./chain"

/** What the Loop executor reads and sends on one of the app's chains, over its shared read client; null without an RPC. */
export function viemLoopChain(chainId: number): LoopChain | null {
  return viemBorrowChain(chainId)
}

/** The connected wallet on `chainId`, or null when none is connected there. */
export async function connectedLoopWallet(chainId: number): Promise<LoopWallet | null> {
  return connectedBorrowWallet(chainId)
}
