import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { createPublicClient, fallback, http, numberToHex, TransactionNotFoundError, TransactionReceiptNotFoundError, type Hex, type Transport } from "viem"
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts"
import { CHAIN_KEYS, chainIds, type ChainKey } from "@/app/lib/chains"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { REAL_ASSET_CHAIN_IDS, type Rpc } from "./chain"
import { Faucet } from "./faucet"
import type { ChainGrantOptions, Minter } from "./grant"
import { DEFAULT_GAS_ETH, GRANT_TOKENS } from "./grants"
import { retryingRpc, sendRawWithRetry, withRetry } from "./retry"
import { convexGrantStore } from "./store"

/**
 * The faucet of this deployment, from its server-only environment, or null when it has none:
 *
 *   FAUCET_SIGNER_PRIVATE_KEY   the faucet wallet's key (0x + 64 hex): a fresh wallet holding a stock of the test tokens
 *                               (supply.ts, scripts/faucet-stock.mjs), never the deployer's; it also pays the gas
 *                               top-ups. Read here only, never logged, never in a NEXT_PUBLIC_ name.
 *   FAUCET_RPC_URL              the RPC of the app's main chain (NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID) for the faucet's
 *                               reads and sends; without it the faucet is off. Several URLs, comma-separated, are
 *                               tried in order (the first is the faucet's own server endpoint, the rest fallbacks).
 *   FAUCET_GAS_ETH              optional: the ETH a wallet is topped up to on its first grant
 *                               (grants.ts DEFAULT_GAS_ETH otherwise; "0" gives none).
 *   CONVEX_FAUCET_SECRET        the secret Convex's faucetGrants functions require (set on the Convex deployment too).
 *
 * The chain id is the app's own; the token,
 * feed and market addresses come from the chain's release manifest as Convex keeps it.
 */

const PRIVATE_KEY = /^0x[0-9a-fA-F]{64}$/
const ETH_AMOUNT = /^\d+(\.\d{1,18})?$/
/**
 * The faucet's fees. Sepolia's base fee can sit near zero and climb for minutes: with the usual 1.2 times the base fee
 * and the node's own tip (2 wei, 21 Dec 2026) a mint priced itself out and stayed "Waiting for a block". Twice the base
 * fee plus a tip, with floors a test network never makes dear.
 */
const MIN_TIP_WEI = 50_000_000n
const MIN_MAX_FEE_WEI = 1_000_000_000n
const FEES_FOR_MS = 12_000

type Env = Readonly<Record<string, string | undefined>>

/**
 * The faucet's RPC URLs per chain: FAUCET_RPC_URL (comma-separated) serves the app's main chain; no other chain has one.
 * The keyless RPC_ETHEREUM_FREE goes first when the faucet is on, so the paid endpoint serves only what it refuses.
 */
export function rpcUrls(env: Env): Readonly<Record<ChainKey, readonly string[] | undefined>> {
  const split = (v: string | undefined) => (v ?? "").split(",").map((u) => u.trim()).filter(Boolean)
  const paid = split(env.FAUCET_RPC_URL)
  const list = paid.length > 0 ? [...new Set([...split(env.RPC_ETHEREUM_FREE), ...paid])] : []
  return { ethereum: list.length > 0 ? list : undefined, base: undefined }
}

/** One URL, or the URLs in order with a fallback; viem's own retry is kept short, the grant's (retry.ts) is the long one. */
function transportOf(urls: readonly string[]): Transport {
  const one = (url: string) => http(url, { retryCount: 2, retryDelay: 400 })
  return urls.length === 1 ? one(urls[0]!) : fallback(urls.map(one), { retryCount: 1 })
}

function signer(env: Env): PrivateKeyAccount | null {
  const key = env.FAUCET_SIGNER_PRIVATE_KEY?.trim()
  if (!key) return null
  if (!PRIVATE_KEY.test(key)) {
    // The value is never repeated, not even in part.
    console.error("faucet: FAUCET_SIGNER_PRIVATE_KEY is not 0x and 64 hex digits; the faucet is off")
    return null
  }
  return privateKeyToAccount(key as Hex)
}

/** The fees a transaction signed now offers. */
export function faucetFees(baseFee: bigint, tip: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  const maxPriorityFeePerGas = tip > MIN_TIP_WEI ? tip : MIN_TIP_WEI
  const twice = baseFee * 2n + maxPriorityFeePerGas
  return { maxPriorityFeePerGas, maxFeePerGas: twice > MIN_MAX_FEE_WEI ? twice : MIN_MAX_FEE_WEI }
}

/**
 * The faucet wallet's sends: each transaction is signed once, then its bytes are sent and sent again on a transient
 * error (retry.ts), so a resend never makes a second transaction; every read is asked again the same way. The gas is the
 * chain's estimate and a quarter more: the lines of a grant change the pools for each other within one block.
 */
export function minterOn(client: ReturnType<typeof createPublicClient>, chainId: number, account: PrivateKeyAccount): Minter {
  const rpc = retryingRpc(client as Rpc)
  let fees: { at: number; value: ReturnType<typeof faucetFees> } | null = null
  const feesNow = async () => {
    if (!fees || Date.now() - fees.at > FEES_FOR_MS) {
      const [block, tip] = await Promise.all([
        rpc.request({ method: "eth_getBlockByNumber", params: ["latest", false] }) as Promise<{ baseFeePerGas?: Hex }>,
        rpc.request({ method: "eth_maxPriorityFeePerGas" }).catch(() => "0x0") as Promise<Hex>,
      ])
      fees = { at: Date.now(), value: faucetFees(BigInt(block.baseFeePerGas ?? "0x0"), BigInt(tip)) }
    }
    return fees.value
  }
  return {
    address: account.address,
    nonce: () => withRetry(() => client.getTransactionCount({ address: account.address, blockTag: "pending" })),
    send: async (tx) => {
      const { to, data, value = 0n, nonce } = tx
      const estimate = rpc.request({ method: "eth_estimateGas", params: [{ from: account.address, to, value: numberToHex(value), ...(data ? { data } : {}) }] })
      const [gas, price] = await Promise.all([estimate, feesNow()])
      const signed = await account.signTransaction({ type: "eip1559", chainId, to, data, value, nonce, gas: (BigInt(gas as Hex) * 5n) / 4n, ...price })
      return sendRawWithRetry(client as Rpc, signed)
    },
    confirmed: async (hash, timeoutMs) => (await withRetry(() => client.waitForTransactionReceipt({ hash, timeout: timeoutMs }))).status === "success",
    status: async (hash) => {
      try {
        return (await withRetry(() => client.getTransactionReceipt({ hash }))).status
      } catch (error) {
        if (!(error instanceof TransactionReceiptNotFoundError)) throw error
      }
      return withRetry(() => client.getTransaction({ hash })).then(
        () => "pending" as const,
        (error: unknown) => {
          if (error instanceof TransactionNotFoundError) return "unknown" as const
          throw error
        },
      )
    },
  }
}

/** The app's public Umbrella records; none when they are absent or cannot be read, and the grant then stakes nothing. */
function umbrellaOf(env: Env): UmbrellaDeployment[] {
  try {
    return umbrellaDeployments(env.NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS || "[]")
  } catch {
    console.error("faucet: NEXT_PUBLIC_AVANA_UMBRELLA_DEPLOYMENTS cannot be read; grants stake nothing")
    return []
  }
}

export function faucetFromEnv(env: Env = process.env): Faucet | null {
  const account = signer(env)
  const convexUrl = env.NEXT_PUBLIC_CONVEX_URL || env.CONVEX_URL
  const secret = env.CONVEX_FAUCET_SECRET ?? ""
  if (!account || !convexUrl || secret.length < 32) return null
  const gas = env.FAUCET_GAS_ETH?.trim()
  if (gas && !ETH_AMOUNT.test(gas)) {
    console.error("faucet: FAUCET_GAS_ETH must be an amount of ETH, such as 0.005; the faucet is off")
    return null
  }
  const store = convexGrantStore(new ConvexHttpClient(convexUrl), secret)
  const ids = chainIds()
  const urls = rpcUrls(env)
  const options: Partial<Record<ChainKey, ChainGrantOptions>> = {}
  for (const chain of CHAIN_KEYS) {
    const list = urls[chain]
    const chainId = ids[chain]
    if (!list || REAL_ASSET_CHAIN_IDS.includes(chainId)) continue
    const rpc = createPublicClient({ transport: transportOf(list) })
    options[chain] = {
      rpc: retryingRpc(rpc as Rpc),
      chainId,
      minter: minterOn(rpc, chainId, account),
      gasEth: gas || DEFAULT_GAS_ETH[chain],
      tokens: GRANT_TOKENS[chain],
      manifest: () => store.manifest(chainId),
      umbrella: umbrellaOf(env),
    }
  }
  return Object.keys(options).length > 0 ? new Faucet(options, store) : null
}
