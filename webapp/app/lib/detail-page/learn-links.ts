import { dexLinksFor } from "@/app/lib/detail-page/dex-links"
import type { BorrowMarketId } from "@/app/lib/markets/filters"

/**
 * A detail page's three "learn more" links, one click each and no menu (C36, Josue 7 Dec 2026):
 * - a pool page (Borrow pool, Loop): the pool on its DEX, X's search for the pair, the DEX on DeFiLlama;
 * - a token page (Lend, Borrow asset): the token on CoinGecko, X's search for it, Google News on it.
 */
export type LearnLinkKind = "dex" | "x" | "defillama" | "coingecko" | "news"

export type LearnLink = {
  kind: LearnLinkKind
  /** The link's name, read out and shown on hover ("Uniswap pool", "X", "DeFiLlama"). */
  label: string
  href: string
  /** The site's own logo (C36: real logos, never a generic icon); X draws its own mark. */
  logoSrc?: string
}

/** Each site's logo in public/: CoinGecko's and DeFiLlama's from their own sites, Google's the app's stock icon. */
const LOGO = {
  coingecko: "/asset-icons/coingecko.png",
  defillama: "/asset-icons/defillama.png",
  news: "/stock-Icons/google.png",
} as const

/**
 * Each DEX's DeFiLlama page. The slugs are DeFiLlama's own (api.llama.fi/protocols, 7 Dec 2026); Aerodrome's Basic
 * pools are Aerodrome V1 and Balancer's v3 pools Balancer V3, read from the venue's name.
 */
function defiLlamaSlug(dex: BorrowMarketId, venue: string): string {
  switch (dex) {
    case "aerodrome-slipstream":
      return /\bbasic\b/i.test(venue) ? "aerodrome-v1" : "aerodrome-slipstream"
    case "balancer":
      return /\bv3\b/i.test(venue) ? "balancer-v3" : "balancer-v2"
    case "curve":
      return "curve-dex"
    case "raydium":
      return "raydium-amm"
    case "meteora":
      return "meteora-dlmm"
    case "orca":
      return "orca-dex"
    default:
      return dex
  }
}

/**
 * CoinGecko's coin ids for the tokens the app lists, checked against api.coingecko.com/api/v3/coins/list
 * (7 Dec 2026). Any other token opens CoinGecko's search for its symbol.
 */
const COINGECKO_IDS: Readonly<Record<string, string>> = {
  USDC: "usd-coin",
  USDT: "tether",
  DAI: "dai",
  ETH: "ethereum",
  WETH: "weth",
  WBTC: "wrapped-bitcoin",
  CBBTC: "coinbase-wrapped-btc",
  BTC: "bitcoin",
  GHO: "gho",
  CRVUSD: "crvusd",
  AAVE: "aave",
  UNI: "uniswap",
  SOL: "solana",
  LINK: "chainlink",
  AERO: "aerodrome-finance",
  CRV: "curve-dao-token",
  FRXUSD: "frax-usd",
  RLUSD: "ripple-usd",
  EURC: "euro-coin",
  USDE: "ethena-usde",
  SUSDE: "ethena-staked-usde",
  PYUSD: "paypal-usd",
  LUSD: "liquity-usd",
  USDG: "global-dollar",
  USDS: "usds",
  WSTETH: "wrapped-steth",
  STETH: "staked-ether",
  RETH: "rocket-pool-eth",
  CBETH: "coinbase-wrapped-staked-eth",
  PEPE: "pepe",
  LDO: "lido-dao",
  MKR: "maker",
  SKY: "sky",
}

/** A symbol as X's cashtag ("$WBTC"); a symbol X cannot tag (spaces, symbols) is searched as written. */
function cashtag(symbol: string): string {
  const clean = symbol.trim()
  return /^[A-Za-z][A-Za-z0-9]{0,11}$/.test(clean) ? `$${clean}` : clean
}

function xSearch(query: string): string {
  return `https://x.com/search?q=${encodeURIComponent(query)}&f=live`
}

function googleNews(query: string): string {
  return `https://news.google.com/search?q=${encodeURIComponent(query)}`
}

/** A token page's links: CoinGecko, X and Google News. */
export function tokenLearnLinks({ symbol, name }: { symbol: string; name?: string | null }): LearnLink[] {
  const upper = symbol.trim().toUpperCase()
  const id = COINGECKO_IDS[upper]
  return [
    {
      kind: "coingecko",
      label: "CoinGecko",
      logoSrc: LOGO.coingecko,
      href: id
        ? `https://www.coingecko.com/en/coins/${id}`
        : `https://www.coingecko.com/en/search?query=${encodeURIComponent(symbol.trim())}`,
    },
    { kind: "x", label: "X", href: xSearch(cashtag(symbol)) },
    { kind: "news", label: "News", href: googleNews(name?.trim() || symbol.trim()), logoSrc: LOGO.news },
  ]
}

/**
 * A pool page's links: the pool on its DEX (its own page on a real chain when the pool's id is known, else the DEX's
 * pools list), X's search for the pair, and the DEX on DeFiLlama, at the venue's version (Uniswap v2, v3, v4). A
 * testnet pool is on no DEX list: its pool link is left out (B8). A pool on a venue the app has no DEX for keeps X and
 * swaps the other two for Google News.
 */
export function poolLearnLinks({
  venue,
  chainLabel,
  poolKey,
  realNetwork,
  testnet = false,
  symbols,
}: {
  venue: string | null | undefined
  chainLabel: string
  poolKey?: string | null
  realNetwork: boolean
  /** Sepolia, Anvil (`isTestnetMode`): the DEX lists none of their pools. */
  testnet?: boolean
  /** The pair's tokens ("WBTC", "USDC"). */
  symbols: readonly string[]
}): LearnLink[] {
  const pair = symbols.map((symbol) => symbol.trim()).filter(Boolean)
  const x: LearnLink = { kind: "x", label: "X", href: xSearch(pair.map(cashtag).join(" ")) }
  const dex = dexLinksFor({ venue, chainLabel, poolKey, realNetwork, testnet })
  if (!dex) return [x, { kind: "news", label: "News", href: googleNews(pair.join(" ")), logoSrc: LOGO.news }]
  return [
    ...(dex.poolHref ? [{ kind: "dex" as const, label: `${dex.name} pool`, href: dex.poolHref, logoSrc: dex.logoSrc }] : []),
    x,
    {
      kind: "defillama",
      label: "DeFiLlama",
      logoSrc: LOGO.defillama,
      href: `https://defillama.com/protocol/${defiLlamaSlug(dex.dex, venue ?? "")}`,
    },
  ]
}
