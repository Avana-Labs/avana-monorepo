import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { createPublicClient, createWalletClient, fallback, http, type Hex, type Transport } from "viem"
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts"
import { CHAIN_KEYS, chainIds, type ChainKey } from "@/app/lib/chains"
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
/** How long a grant waits for one transaction's receipt. */
const RECEIPT_TIMEOUT_MS = 120_000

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

/**
 * The faucet wallet's sends: each transaction is prepared and signed once, then its bytes are sent and sent again on a
 * transient error (retry.ts), so a resend never makes a second transaction; every read is asked again the same way.
 */
function minterOn(transport: Transport, rpc: ReturnType<typeof createPublicClient>, account: PrivateKeyAccount): Minter {
  const wallet = createWalletClient({ account, transport })
  return {
    address: account.address,
    nonce: () => withRetry(() => rpc.getTransactionCount({ address: account.address, blockTag: "pending" })),
    send: async (tx) => {
      const request = await withRetry(() =>
        wallet.prepareTransactionRequest({ account, to: tx.to, data: tx.data, value: tx.value, nonce: tx.nonce, chain: null }),
      )
      const signed = await account.signTransaction(request as Parameters<PrivateKeyAccount["signTransaction"]>[0])
      return sendRawWithRetry(rpc as Rpc, signed)
    },
    confirmed: async (hash) =>
      (await withRetry(() => rpc.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS }))).status === "success",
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
    const transport = transportOf(list)
    const rpc = createPublicClient({ transport })
    options[chain] = {
      rpc: retryingRpc(rpc as Rpc),
      chainId,
      minter: minterOn(transport, rpc, account),
      gasEth: gas || DEFAULT_GAS_ETH[chain],
      tokens: GRANT_TOKENS[chain],
      manifest: () => store.manifest(chainId),
    }
  }
  return Object.keys(options).length > 0 ? new Faucet(options, store) : null
}
