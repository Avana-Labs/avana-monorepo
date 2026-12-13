/**
 * The app's chains. There are two, Ethereum and Base; the environment says which chain id each one
 * has on the network the app runs on (1 and 8453 on mainnet, the local or test chain ids
 * elsewhere), so moving between networks changes env only.
 */

export type ChainKey = "ethereum" | "base"

export const CHAIN_KEYS: readonly ChainKey[] = ["ethereum", "base"]

export const CHAIN_NAMES: Readonly<Record<ChainKey, string>> = { ethereum: "Ethereum", base: "Base" }

function envChainId(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim())
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

/** Chain id per chain. NEXT_PUBLIC_ variables are read by name so Next.js inlines them. */
export function chainIds(): Readonly<Record<ChainKey, number>> {
  return {
    ethereum: envChainId(process.env.NEXT_PUBLIC_AVANA_ETHEREUM_CHAIN_ID, 1),
    base: envChainId(process.env.NEXT_PUBLIC_AVANA_BASE_CHAIN_ID, 8453),
  }
}

/** The chain views served by this deployment. Defaults to both on public deployments. */
export function enabledChainKeys(): readonly ChainKey[] {
  const requested = process.env.NEXT_PUBLIC_AVANA_ENABLED_CHAINS?.split(",").map((key) => key.trim())
  const enabled = CHAIN_KEYS.filter((key) => requested?.includes(key))
  return enabled.length ? enabled : CHAIN_KEYS
}

export function walletChainName(key: ChainKey): string {
  const id = chainIds()[key]
  return (id === 31337 || id === 31338) && enabledChainKeys().length === 1 ? "Anvil" : CHAIN_NAMES[key]
}

/** The testnets' own names, as the wallet shows them. */
const TESTNET_NAMES: Readonly<Record<number, string>> = { 11155111: "Ethereum Sepolia", 84532: "Base Sepolia" }

/**
 * A chain key as a user reads it: "Ethereum Sepolia" on the testnet, "Ethereum" on mainnet, never the bare key
 * ("ethereum" in the Borrow asset picker, B8). Any other text is returned as it is.
 */
export function networkLabel(key: string): string {
  if (!(CHAIN_KEYS as readonly string[]).includes(key)) return key
  return TESTNET_NAMES[chainIds()[key as ChainKey]] ?? CHAIN_NAMES[key as ChainKey]
}

/** The chain an EVM chain id belongs to on this network, or null for any other chain. */
export function chainKey(chainId: number | undefined): ChainKey | null {
  if (chainId === undefined) return null
  const ids = chainIds()
  return CHAIN_KEYS.find((key) => ids[key] === chainId) ?? null
}

/**
 * Solana is not an EVM chain and has no EVM chain id. Sandbox markets on the Solana DEX Spokes carry
 * this sentinel (Solana mainnet's id in the SPL token list) so their chain reads "Solana"; it is never
 * a wallet or RPC chain id.
 */
export const SOLANA_CHAIN_ID = 101

/**
 * Ethereum's and Base's public chain ids (mainnet and Sepolia), which name the same chain on every build. The Sandbox
 * catalog carries mainnet ids on every build, and on a testnet or developer build `chainKey` knows only that build's
 * own ids: its Ethereum and Base markets then had no chain, so the Ethereum and Base filters hid every one (C18).
 */
const PUBLIC_CHAIN_KEYS: Readonly<Record<number, ChainKey>> = {
  1: "ethereum",
  11155111: "ethereum",
  8453: "base",
  84532: "base",
}

/**
 * The chain a chain id names, for labels and market filters: this network's chains first, then Ethereum's and Base's
 * public ids. Never for sending: an action's chain is `chainKey`, this build's own.
 */
export function displayChainKey(chainId: number | undefined): ChainKey | null {
  if (chainId === undefined) return null
  return chainKey(chainId) ?? PUBLIC_CHAIN_KEYS[chainId] ?? null
}

/** "Ethereum" or "Base" for a chain id of this network or their public ids, "Solana" for the Solana sentinel, else null. */
export function chainName(chainId: number | undefined): string | null {
  if (chainId === SOLANA_CHAIN_ID) return "Solana"
  const key = displayChainKey(chainId)
  return key ? CHAIN_NAMES[key] : null
}

/** The chain the app opens on (NEXT_PUBLIC_AVANA_CHAIN_ID); Ethereum when unset or unknown. */
export function defaultChainKey(): ChainKey {
  const desired = chainKey(envChainId(process.env.NEXT_PUBLIC_AVANA_CHAIN_ID, 0))
  const enabled = enabledChainKeys()
  return desired && enabled.includes(desired) ? desired : enabled[0]!
}
