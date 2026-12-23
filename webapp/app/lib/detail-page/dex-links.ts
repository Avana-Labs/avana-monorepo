import { BORROW_MARKET_OPTIONS, borrowMarketForSpoke, type BorrowMarketId } from "@/app/lib/markets/filters"

/**
 * Where an LP detail page's globe menu sends people (UX21, Josue 5 Dec): the pool on its DEX, the DEX's own website,
 * and the pool contract on the explorer (the page's contract chip has that link). The pool page is exact only on a
 * real chain with the pool's own id; a Sandbox pool is not on the real DEX, so its row opens the DEX's pools list
 * instead. A testnet pool (Sepolia, Anvil) has no DEX page at all: the DEX lists mainnet pools only, so no pool link is
 * given (B8, 23 Dec: a Sepolia v4 pool linked Uniswap's Ethereum list).
 */
export type DexLinks = {
  dex: BorrowMarketId
  /** The brand as people say it: "Uniswap", "Aerodrome", "Curve". */
  name: string
  /** The DEX's mark, as the market filters and the venue chip show it. */
  logoSrc: string
  /** The pool's own page, or the DEX's pools list when the pool cannot be addressed there; null on a testnet. */
  poolHref: string | null
  /** True when `poolHref` is this pool's own page. */
  poolIsExact: boolean
  websiteHref: string
}

/** A network mode whose pools are on no real DEX and in no DEX's lists: every chain mode but the Sandbox. */
export function isTestnetMode(mode: string | null | undefined): boolean {
  return mode != null && mode !== "sandbox"
}

/**
 * The venue name that says which DEX version a pool is on: the first of `candidates` naming one ("Uniswap v4 Stable
 * LPs"), else the first given. A Borrow pool's DEX label reads "Uniswap" alone, which read as v3 (B8, 23 Dec: a v4
 * pool linked DeFiLlama's Uniswap V3).
 */
export function versionedVenue(...candidates: ReadonlyArray<string | null | undefined>): string | undefined {
  const named = candidates.filter((candidate): candidate is string => Boolean(candidate?.trim()))
  return named.find((candidate) => /\bv\s*\d\b/i.test(candidate) && borrowMarketForSpoke(candidate) !== null) ?? named[0]
}

type DexSite = { website: string; pools: (chain: string) => string }

/** Each DEX's website and pools list. */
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

/** The chains Uniswap's explore pages name, by the app's chain label; any other EVM chain reads as Ethereum. */
const UNISWAP_CHAINS = new Set(["ethereum", "base", "arbitrum", "optimism", "polygon", "unichain", "bnb", "avalanche"])

function uniswapChain(chainLabel: string): string {
  const chain = chainLabel.trim().toLowerCase().split(/\s+/)[0] ?? ""
  return UNISWAP_CHAINS.has(chain) ? chain : "ethereum"
}

/** A v2/v3 pool address (20 bytes) or a v4 PoolId (32 bytes). */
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
  /** The pool's venue or Spoke label ("Uniswap v4", "Uniswap v3 Stable LPs", "Aerodrome Slipstream"). */
  venue: string | null | undefined
  /** The pool's chain as the hero writes it ("Ethereum", "Base"). */
  chainLabel: string
  /** The pool's own address or v4 PoolId, when the page knows it. */
  poolKey?: string | null
  /** False in Sandbox, Anvil and Sepolia: their pools are not on the real DEX. */
  realNetwork: boolean
  /** Sepolia, Anvil: no pool link at all (`isTestnetMode`). */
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
