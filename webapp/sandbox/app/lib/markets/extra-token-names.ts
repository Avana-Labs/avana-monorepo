import { getRegistryToken } from "@sandbox/app/lib/tokens/registry"

// Leaf module (no catalog imports) so light callers like the wallet rows can name tokens without
// pulling the Lend / swap catalogs that `token-names.ts` merges in.

/**
 * Token names the Lend and swap catalogs may not list, as Aave names each token ("Coinbase BTC"); cbETH alone differs:
 * "Coinbase ETH", the owner's choice over Aave's "Coinbase Wrapped Staked ETH".
 */
export const EXTRA_NAMES: Record<string, string> = {
  AURA: "Aura Finance",
  BAL: "Balancer",
  BRETT: "Brett",
  CBBTC: "Coinbase BTC",
  CBETH: "Coinbase ETH",
  CRV: "Curve DAO Token",
  CRVUSD: "Curve USD",
  DAI: "Dai Stablecoin",
  DEGEN: "Degen",
  EURC: "EURC",
  FRAX: "Frax",
  FRXUSD: "Frax USD",
  LDO: "Lido DAO Token",
  LUSD: "LUSD Stablecoin",
  MIM: "Magic Internet Money",
  OP: "Optimism",
  PYUSD: "PayPal USD",
  RETH: "Rocket Pool ETH",
  RLUSD: "RLUSD",
  SDAI: "Savings Dai",
  SUSDE: "Staked USDe",
  TBTC: "tBTC v2",
  UNI: "Uniswap",
  "USD+": "Overnight USD+",
  USDE: "USDe",
  USDG: "Global Dollar",
  USDS: "USDS Stablecoin",
  VIRTUAL: "Virtual Protocol",
  WEETH: "Wrapped eETH",
  WELL: "Moonwell",
  WETH: "Wrapped Ether",
  ZORA: "Zora",
}

/** Name for a token outside the Lend and swap catalogs, or undefined. */
export function extraTokenName(symbol: string): string | undefined {
  const key = symbol.trim().toUpperCase()
  return EXTRA_NAMES[key] ?? getRegistryToken(key)?.name
}
