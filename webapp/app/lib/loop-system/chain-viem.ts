import { connectedBorrowWallet, viemBorrowChain } from "@/app/lib/borrow-system/chain-execution-viem"
import type { BatchKind } from "@/app/lib/routers/atomic-batch"
import type { SendFollower } from "@/app/lib/routers/held-send"
import type { LoopChain, LoopWallet } from "./chain"

/** What the Loop executor reads and sends on one of the app's chains, over its shared read client; null without an RPC. */
export function viemLoopChain(chainId: number): LoopChain | null {
  return viemBorrowChain(chainId)
}

/** The connected wallet; with `calls` (a Loop open), setup goes out as calls with the router call. */
export async function connectedLoopWallet(chainId: number, options: { calls?: BatchKind; follower?: SendFollower } = {}): Promise<LoopWallet | null> {
  return connectedBorrowWallet(chainId, options)
}
