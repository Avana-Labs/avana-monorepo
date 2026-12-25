import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke, type BorrowMarketId } from "@/app/lib/markets/filters"

/**
 * Where an LP detail page's globe menu sends people: the pool on its DEX, the DEX's own website,
 * and the pool contract on the explorer (the page's contract chip has that link). The pool page is exact only on a
 * real chain with the pool's own id; a Sandbox pool is not on the real DEX, so its row opens the DEX's pools list
 * instead. A testnet pool (Sepolia, Anvil) has no DEX page at all: the DEX lists mainnet pools only, so no pool link is
 * given (a Sepolia v4 pool linked Uniswap's Ethereum list).
 */
export type DexLinks = {
  dex: BorrowMarketId
  name: string
  logoSrc: string
  poolHref: string | null
  poolIsExact: boolean
  websiteHref: string
}

export function isTestnetMode(mode: string | null | undefined): boolean {
  return mode != null && mode !== "sandbox"
}

export function versionedVenue(...candidates: ReadonlyArray<string | null | undefined>): string | undefined {
  const named = candidates.filter((candidate): candidate is string => Boolean(candidate?.trim()))
  return named.find((candidate) => /\bv\s*\d\b/i.test(candidate) && borrowMarketForSpoke(candidate) !== null) ?? named[0]
}

type DexSite = { website: string; pools: (chain: string) => string }

const DEX_SITES: Record<BorrowMarketId, DexSite> = {
  "uniswap-v2": { website: "https://uniswap.org", pools: (chain) => `https://app.uniswap.org/explore/pools/${chain}` },
  "uniswap-v3": { website: "https://uniswap.org", pools: (chain) => `https://app.uniswap.org/explore/pools/${chain}` },
  "uniswap-v4": { website: "https://uniswap.org", pools: (chain) => `https://app.uniswap.org/explore/pools/${chain}` },
  "aerodrome-slipstream": { website: "https://aerodrome.finance", pools: () => "https://aerodrome.finance/liquidity" },
  balancer: { website: "https://balancer.fi", pools: () => "https://balancer.fi/pools" },
  curve: { website: "https://www.curve.finance", pools: () => "https://www.curve.finance/dex/ethereum/pools" },
  raydium: { website: "https://raydium.io", pools: () => "https://raydium.io/liquidity-pools/" },
  meteora: { website: "https://www.meteora.ag", pools: () => "https://app.meteora.ag" },
  orca: { website: "https://www.orca.so", pools: () => "https://www.orca.so/pools" },
  pumpswap: { website: "https://pump.fun", pools: () => "https://swap.pump.fun" },
}

const UNISWAP_CHAINS = new Set(["ethereum", "base", "arbitrum", "optimism", "polygon", "unichain", "bnb", "avalanche"])

function uniswapChain(chainLabel: string): string {
  const chain = chainLabel.trim().toLowerCase().split(/\s+/)[0] ?? ""
  return UNISWAP_CHAINS.has(chain) ? chain : "ethereum"
}

function isPoolKey(value: string | null | undefined): value is string {
  return typeof value === "string" && /^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(value)
}

export function dexLinksFor({
  venue,
  chainLabel,
  poolKey,
  realNetwork,
  testnet = false,
}: {
  venue: string | null | undefined
  chainLabel: string
  poolKey?: string | null
  realNetwork: boolean
  testnet?: boolean
}): DexLinks | null {
  const dex = venue ? borrowMarketForSpoke(venue) : null
  if (!dex) return null
  const option = BORROW_MARKET_OPTIONS.find((entry) => entry.id === dex)
  const site = DEX_SITES[dex]
  const isUniswap = dex.startsWith("uniswap")
  const chain = isUniswap ? uniswapChain(chainLabel) : ""
  const poolIsExact = isUniswap && realNetwork && !testnet && isPoolKey(poolKey)
  return {
    dex,
    name: option ? option.label.split(/\s+/)[0]! : dex,
    logoSrc: option?.iconSrc ?? "",
    poolHref: testnet ? null : poolIsExact ? `${site.pools(chain)}/${poolKey!.toLowerCase()}` : site.pools(chain),
    poolIsExact,
    websiteHref: site.website,
  }
}
