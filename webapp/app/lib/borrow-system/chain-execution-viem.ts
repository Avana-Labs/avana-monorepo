import type { Account, Chain, PublicClient, Transport, WalletClient } from "viem"
import { chainPublicClient } from "@/app/lib/chain/public-client"
import type { RouterChain, RouterWallet } from "@/app/lib/routers/pull"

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
    async estimateGas({ account, to, data, value }) {
      try {
        return await client.estimateGas({ account, to, data, ...(value ? { value } : {}) })
      } catch {
        return null
      }
    },
    async waitForReceipt(hash) {
      const receipt = await client.waitForTransactionReceipt({ hash })
      return { status: receipt.status, logs: receipt.logs }
    },
  }
}

/** What sending reads from one of the app's chains, over its shared read client; null without an RPC. */
export function viemBorrowChain(chainId: number): RouterChain | null {
  const client = chainPublicClient(chainId)
  return client ? viemRouterChain(client) : null
}

/** A router call's wallet over a viem wallet client: one transaction per action, and its EIP-712 signatures. */
export function viemRouterWallet(client: WalletClient<Transport, Chain, Account>, chainId = client.chain.id): RouterWallet {
  return {
    account: client.account.address,
    chainId,
    sendTransaction: ({ to, data, value, gas }) =>
      client.sendTransaction({ account: client.account, chain: client.chain, to, data, ...(value ? { value } : {}), ...(gas ? { gas } : {}) }),
    signTypedData: (request) =>
      client.signTypedData({ account: client.account, ...request } as Parameters<typeof client.signTypedData>[0]),
  }
}

/** The connected wallet on `chainId`, or null when none is connected there. */
export async function connectedBorrowWallet(chainId: number): Promise<RouterWallet | null> {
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
    const client = await getWalletClient(wagmiConfig, { chainId: chainId as never })
    return viemRouterWallet(client as WalletClient<Transport, Chain, Account>, chainId)
  } catch {
    // No wallet connected, or not on this chain.
    return null
  }
}
