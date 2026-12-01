import { viemRouterChain } from "@/app/lib/borrow-system/chain-execution-viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import type { SwapChain } from "./swap-execution"

/** What sending a swap reads from the swap chain, over its shared read client; null without an RPC. */
export function swapChain(chainId: number): SwapChain | null {
  const client = chainPublicClient(chainId)
  if (!client) return null
  return { ...viemRouterChain(client), getCode: (address) => client.getCode({ address }) }
}
