import { createPublicClient, http, type Account, type Chain, type PublicClient, type Transport, type WalletClient } from "viem"
import { viemRouterChain, viemRouterWallet } from "@/app/lib/borrow-system/chain-execution-viem"
import { SWAP_CHAIN_ID } from "./catalog"
import type { SwapChain, SwapWallet } from "./swap-execution"

/** A read client for the Ethereum chain of this network (NEXT_PUBLIC_RPC_ETHEREUM), or null without one. */
export function swapPublicClient(): PublicClient | null {
  const url = process.env.NEXT_PUBLIC_RPC_ETHEREUM?.trim()
  return url ? createPublicClient({ transport: http(url) }) : null
}

/** What sending a swap reads from the chain, over a viem public client. */
export function viemSwapChain(client: PublicClient): SwapChain {
  return viemRouterChain(client)
}

/** The connected wallet on the swap chain, or null when none is connected there. */
export async function connectedSwapWallet(): Promise<SwapWallet | null> {
  try {
    const [{ getWalletClient }, { wagmiConfig }] = await Promise.all([import("wagmi/actions"), import("@/app/lib/web3/web3-provider")])
    const client = await getWalletClient(wagmiConfig, { chainId: SWAP_CHAIN_ID as never })
    return viemRouterWallet(client as WalletClient<Transport, Chain, Account>, SWAP_CHAIN_ID)
  } catch {
    // No wallet connected, or not on the swap chain.
    return null
  }
}
