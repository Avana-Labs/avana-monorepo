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

/** "Ethereum" or "Base" for a chain id of this network, "Solana" for the Solana sentinel, else null. */
export function chainName(chainId: number | undefined): string | null {
  if (chainId === SOLANA_CHAIN_ID) return "Solana"
  const key = chainKey(chainId)
  return key ? CHAIN_NAMES[key] : null
}

/** The chain the app opens on (NEXT_PUBLIC_AVANA_CHAIN_ID); Ethereum when unset or unknown. */
export function defaultChainKey(): ChainKey {
  const desired = chainKey(envChainId(process.env.NEXT_PUBLIC_AVANA_CHAIN_ID, 0))
  const enabled = enabledChainKeys()
  return desired && enabled.includes(desired) ? desired : enabled[0]!
}
