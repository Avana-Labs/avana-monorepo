import { createPublicClient, fallback, http, type Chain, type PublicClient, type Transport } from "viem"
import { APP_CHAINS } from "@/app/lib/web3/target-chain"
import { PUBLIC_NODES } from "@/lib/public-nodes.mjs"

/**
 * Multicall3, at the same address on Ethereum, Base, their test networks and the local nodes (services/common
 * `MULTICALL3_ADDRESS`). The chains built from env (a testnet, the local nodes) do not name it, so it is added here.
 */
export const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11" as const

/**
 * SPEED (17 Dec): one Portfolio load sent 33 to 178 POSTs to the RPC relay, each a 130 ms round trip. Reads made within
 * this window now share one request: contract reads as one Multicall3 `eth_call`, everything else (balances, the block
 * number, simulations) as one JSON-RPC batch, which the relay answers together. 16 ms is one frame: the reads every
 * hook starts in the same render land in the same request.
 */
export const READ_BATCH_WAIT_MS = 16

/** The Multicall3 batch every read client uses (viem's default is 1 KB of calldata, sent in the same tick only). */
export const READ_MULTICALL_BATCH = { batchSize: 16_384, wait: READ_BATCH_WAIT_MS } as const

/** A read transport that sends the window's requests as one POST (the relay takes up to 50 a batch). */
export const readTransport = (url: string | undefined) =>
  http(url, { batch: { wait: READ_BATCH_WAIT_MS, batchSize: 40 } })

/** How long the public node may take before the relay is asked: it answers in well under a second. */
const PUBLIC_NODE_TIMEOUT_MS = 4_000
/** A public node that failed or rate limited is passed over this long, so a down node does not slow every read. */
const PUBLIC_NODE_COOLDOWN_MS = 30_000
const coolingUntil = new Map<string, number>()

/** Reads a public node answers null for a transaction it has not seen or no longer keeps: the relay may know it. */
const NULL_WHEN_UNSEEN = new Set(["eth_getTransactionByHash", "eth_getTransactionReceipt"])

/** A public node's transport, skipped for a while after it is down, slow or over its limit. */
function publicNode(url: string): Transport {
  const direct = http(url, { batch: { wait: READ_BATCH_WAIT_MS, batchSize: 40 }, timeout: PUBLIC_NODE_TIMEOUT_MS, retryCount: 0 })
  return (options) => {
    const transport = direct({ ...options, timeout: PUBLIC_NODE_TIMEOUT_MS })
    return {
      ...transport,
      request: (async (args: never, requestOptions: never) => {
        if ((coolingUntil.get(url) ?? 0) > Date.now()) throw new Error("Public node cooling down")
        try {
          const answer: unknown = await transport.request(args, requestOptions)
          // `fallback` takes any answer as final, so a null is thrown to ask the next node (24 Dec: "Can't load").
          if (answer == null && NULL_WHEN_UNSEEN.has((args as { method: string }).method)) {
            throw new Error("Public node does not know the transaction")
          }
          return answer
        } catch (error) {
          // Only a node that did not serve the request rests: a refused call (a revert, an old block) is an answer.
          const { name, code } = error as { name?: string; code?: number }
          if (name === "HttpRequestError" || name === "TimeoutError" || code === -32005) coolingUntil.set(url, Date.now() + PUBLIC_NODE_COOLDOWN_MS)
          throw error
        }
      }) as typeof transport.request,
    }
  }
}

/**
 * How the browser reads a chain: from its keyless public nodes in their order, and through the app's relay when they
 * fail or lack what is asked (viem's `fallback`; a revert is an answer and is not asked twice). A visitor's reads then
 * cost neither the paid node nor a server function, however many visitors there are. `url` is the relay (`chainRpcUrl`).
 */
export function chainTransport(chainId: number, url: string | undefined): Transport {
  const nodes = typeof window === "undefined" ? [] : (PUBLIC_NODES[chainId] ?? [])
  return nodes.length > 0 ? fallback([...nodes.map(publicNode), readTransport(url)], { retryCount: 1 }) : readTransport(url)
}

const clients = new Map<number, PublicClient>()

/** How often a client checks for a new block: once per block time (Base 2 s, polled every 4 s; Ethereum 12 s). */
export function blockPollMs(chainId: number): number {
  return chainId === 8453 || chainId === 84532 ? 4_000 : 12_000
}

/** The chain with a Multicall3 address, which viem needs to batch reads. */
export function withMulticall(chain: Chain): Chain {
  if (chain.contracts?.multicall3) return chain
  return { ...chain, contracts: { ...chain.contracts, multicall3: { address: MULTICALL3_ADDRESS } } }
}

/**
 * A read client for one of the app's chains (Ethereum or Base on this network), over the RPC env sets for it, or null
 * when the chain is not one of the app's or has no RPC. One client per chain, shared by every chain read. Contract reads
 * made in the same tick go out as one Multicall3 `eth_call` (a wallet's lend reserves and balances, its borrow accounts
 * and their fees), so a position refresh costs one request per chain, not one per reserve.
 */
export function chainPublicClient(chainId: number): PublicClient | null {
  const cached = clients.get(chainId)
  if (cached) return cached
  const chain = APP_CHAINS.find((c) => c.id === chainId)
  const url = chain?.rpcUrls.default.http[0]
  if (!chain || !url) return null
  const client = createPublicClient({
    chain: withMulticall(chain),
    transport: chainTransport(chainId, url),
    // One request per window of reads (see READ_BATCH_WAIT_MS) and one head check per block, not every 4 s.
    batch: { multicall: READ_MULTICALL_BATCH },
    pollingInterval: blockPollMs(chainId),
  }) as PublicClient
  clients.set(chainId, client)
  return client
}
