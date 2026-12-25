import "server-only"
import { ConvexHttpClient } from "convex/browser"
import { createPublicClient, fallback, http, type Hex, type Transport } from "viem"
import { CHAIN_KEYS, chainIds, type ChainKey } from "@/app/lib/chains"
import { umbrellaDeployments, type UmbrellaDeployment } from "@/app/lib/umbrella/deployment"
import { REAL_ASSET_CHAIN_IDS, type Rpc } from "./chain"
import { Faucet } from "./faucet"
import type { ChainGrantOptions } from "./grant"
import { DEFAULT_GAS_ETH, GRANT_TOKENS } from "./grants"
import { joinedCalls, keptReads } from "./reads"
import { retryingRpc } from "./retry"
import { convexFaucetQueue } from "./store"
import { faucetWallets } from "./wallets"

/**
 * The faucet of this deployment, from its server-only environment, or null when it has none:
 *
 *   FAUCET_SIGNER_PRIVATE_KEY   the faucet wallet's key (0x + 64 hex): a fresh wallet holding a stock of the test tokens
 *                               (scripts/faucet-stock.mjs), never the deployer's; it also pays the ETH
 *                               top-ups, and the keys of the sending wallets come from it (wallets.ts). Read here only, never logged, never in a NEXT_PUBLIC_ name.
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
 * The wallets that send tokens and LPs side by side: together they fill more than one Ethereum block. Sixteen gave a
 * crowd of 1,000 its first share in half the time thirty-two did, with fewer node requests; sixty-four filled the
 * blocks past their room and waited longest.
 */
export const SENDING_WALLETS = 16
/** How long a read every wallet's grant shares is kept. */
const SHARED_FOR_MS = 30_000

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

function signerKey(env: Env): Hex | null {
  const key = env.FAUCET_SIGNER_PRIVATE_KEY?.trim()
  if (!key) return null
  if (!PRIVATE_KEY.test(key)) {
    // The value is never repeated, not even in part.
    console.error("faucet: FAUCET_SIGNER_PRIVATE_KEY is not 0x and 64 hex digits; the faucet is off")
    return null
  }
  return key as Hex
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

function build(env: Env): Faucet | null {
  const key = signerKey(env)
  const convexUrl = env.NEXT_PUBLIC_CONVEX_URL || env.CONVEX_URL
  const secret = env.CONVEX_FAUCET_SECRET ?? ""
  if (!key || !convexUrl || secret.length < 32) return null
  const gas = env.FAUCET_GAS_ETH?.trim()
  if (gas && !ETH_AMOUNT.test(gas)) {
    console.error("faucet: FAUCET_GAS_ETH must be an amount of ETH, such as 0.005; the faucet is off")
    return null
  }
  const queue = convexFaucetQueue(new ConvexHttpClient(convexUrl), secret)
  const ids = chainIds()
  const urls = rpcUrls(env)
  const options: Partial<Record<ChainKey, ChainGrantOptions>> = {}
  for (const chain of CHAIN_KEYS) {
    const list = urls[chain]
    const chainId = ids[chain]
    if (!list || REAL_ASSET_CHAIN_IDS.includes(chainId)) continue
    const client = createPublicClient({ transport: transportOf(list) })
    const rpc = joinedCalls(retryingRpc(client as Rpc))
    let manifest: { at: number; read: ReturnType<typeof queue.manifest> } | null = null
    options[chain] = {
      rpc,
      shared: keptReads(rpc, SHARED_FOR_MS),
      chainId,
      wallets: faucetWallets(client, chainId, key, SENDING_WALLETS),
      gasEth: gas || DEFAULT_GAS_ETH[chain],
      tokens: GRANT_TOKENS[chain],
      manifest: () => {
        if (!manifest || Date.now() - manifest.at > SHARED_FOR_MS) {
          const read = queue.manifest(chainId)
          manifest = { at: Date.now(), read }
          read.catch(() => (manifest = null))
        }
        return manifest.read
      },
      umbrella: umbrellaOf(env),
    }
  }
  return Object.keys(options).length > 0 ? new Faucet(options, queue) : null
}

let running: Faucet | null | undefined

/** This server's one faucet: its workers and shared reads serve every request it takes. */
export function faucetFromEnv(env?: Env): Faucet | null {
  if (env) return build(env)
  if (running === undefined) running = build(process.env)
  return running
}
