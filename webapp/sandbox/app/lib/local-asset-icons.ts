import { registryIconPath } from "@sandbox/app/lib/tokens/registry"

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
  // Solana DEX Spoke tokens and DEX logos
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

/** Neutral local token placeholder used when a symbol has no mapped icon. */
export const LOCAL_ASSET_ICON_FALLBACK = "/asset-icons/placeholder.png"

export function getLocalAssetIcon(key: string) {
  const normalized = key.trim().toUpperCase()
  // New tokens (stocks, …) declare a full icon path in the token registry — prefer it.
  const registryIcon = registryIconPath(normalized)
  if (registryIcon) return registryIcon
  const slug = LOCAL_ASSET_ICON_SLUGS[normalized]
  // Always resolve to a real local file so an unmapped symbol shows a neutral
  // token placeholder instead of triggering a 404 for the missing icon.
  return slug ? `/asset-icons/${slug}.png` : LOCAL_ASSET_ICON_FALLBACK
}

