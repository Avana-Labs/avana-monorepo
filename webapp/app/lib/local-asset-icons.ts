import { registryIconPath, registryIconPaths } from "@/app/lib/tokens/registry"

const LOCAL_ASSET_ICON_SLUGS: Record<string, string> = {
  AVA: "ava",
  USDC: "usdc",
  USDT: "usdt",
  DAI: "dai",
  ETH: "eth",
  WETH: "weth",
  BTC: "btc",
  WBTC: "wbtc",
  CBBTC: "cbbtc",
  STETH: "steth",
  WSTETH: "wsteth",
  SOL: "sol",
  ARB: "arb",
  OP: "op",
  GHO: "gho",
  USDE: "usde",
  USDS: "usds",
  TBTC: "tbtc",
  "3CRV": "3crv",
  CRVUSD: "crvusd",
  CRV: "crv",
  FRAX: "frax",
  EURC: "eurc",
  SDAI: "sdai",
  RETH: "reth",
  CBETH: "cbeth",
  WEETH: "weeth",
  AAVE: "aave",
  UNI: "uni",
  LDO: "ldo",
  BAL: "bal",
  COW: "cowswap",
  GNO: "gno",
  AURA: "aura",
  AERO: "aero",
  DEGEN: "degen",
  BRETT: "brett",
  WELL: "well",
  MOG: "mog",
  "USD+": "usd-plus",
  POLYGON: "polygon",
  MATIC: "polygon",
  BASE: "base",
  BNB: "bnb",
  BLAST: "blast",
  WORLD: "world",
  "WORLD CHAIN": "world",
  AVALANCHE: "avalanche",
  AVAX: "avalanche",
  ZORA: "zora",
  LIDO: "ldo",
  PANCAKESWAP: "pancakeswap",
  "CONVEX FINANCE": "convex",
  "ROCKET POOL": "rocket-pool",
  COMPOUND: "compound",
  CHAINLINK: "chainlink",
  LINK: "chainlink",
  SUSHISWAP: "sushiswap",
  FRXUSD: "frxusd",
  USDG: "usdg",
  RLUSD: "rlusd",
  RAY: "ray",
  JUP: "jup",
  TRUMP: "trump",
  MET: "met",
  JITOSOL: "jitosol",
  MSOL: "msol",
  JUPSOL: "jupsol",
  BSOL: "bsol",
  PYUSD: "pyusd",
  JUPUSD: "jupusd",
  WLFI: "wlfi",
  PUMP: "pump",
  PENGU: "pengu",
  TROLL: "troll",
  CATE: "cate",
  RAYDIUM: "raydium",
  METEORA: "meteora",
  ORCA: "orca",
  PUMPSWAP: "pumpswap",
}

export const LOCAL_ASSET_ICON_FALLBACK = "/asset-icons/placeholder.png"

export function getLocalAssetIcon(key: string) {
  const normalized = key.trim().toUpperCase()
  const registryIcon = registryIconPath(normalized)
  if (registryIcon) return registryIcon
  const slug = LOCAL_ASSET_ICON_SLUGS[normalized]
  return slug ? `/asset-icons/${slug}.png` : LOCAL_ASSET_ICON_FALLBACK
}

/** The symbol's own local icon, or undefined when it has none (rather than the neutral placeholder), so the caller draws the token's initials: a token new to a chain, with no icon file yet, never reads as a blank gray circle. */
export function localAssetIconOrUndefined(key: string): string | undefined {
  const icon = getLocalAssetIcon(key)
  return icon === LOCAL_ASSET_ICON_FALLBACK ? undefined : icon
}

/** Bump when any icon file changes: icons are served immutable, so this query is their cache key. */
export const LOCAL_ICON_VERSION = "5"

/** The one size icons are served at (scripts/generate-icon-variants.mjs): a 64px icon at 2x, about 4 KB. */
export const LOCAL_ICON_WIDTH = 128
const LOCAL_ICON = /^\/(asset-icons|stock-Icons)\/(?:w\d+\/)?([^/?]+)\.(?:png|webp)(?:\?.*)?$/

export function localIconSrc(src: string): string {
  const match = LOCAL_ICON.exec(src)
  return match ? `/${match[1]}/w${LOCAL_ICON_WIDTH}/${match[2]}.webp?v=${LOCAL_ICON_VERSION}` : src
}

export function allLocalIconSrcs(): string[] {
  const own = Object.values(LOCAL_ASSET_ICON_SLUGS).map((slug) => `/asset-icons/${slug}.png`)
  return [...new Set([...own, "/asset-icons/network.png", ...registryIconPaths()].map(localIconSrc))]
}
