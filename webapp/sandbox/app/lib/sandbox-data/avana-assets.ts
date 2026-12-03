/**
 * Avana's assets: the only tokens the Sandbox lends, loops or puts in a starter wallet (C3). They are the tokens the
 * app itself trades on a chain (`app/lib/swap-system/catalog.ts`: ETH, WETH, USDC, USDT, GHO, WBTC, wstETH, AAVE and
 * LINK) and cbBTC, which Avana's Smart Loops pair with WBTC. The seed test keeps this list in step with the app's.
 *
 * Borrow pools keep the tokens of the venues they list; only what the Sandbox seeds for the visitor (supplies, loops
 * and pledged pools) is held to this list.
 */
export const AVANA_ASSET_SYMBOLS: ReadonlySet<string> = new Set([
  "ETH",
  "WETH",
  "USDC",
  "USDT",
  "GHO",
  "WBTC",
  "CBBTC",
  "WSTETH",
  "AAVE",
  "LINK",
])

export function isAvanaAsset(symbol: string): boolean {
  return AVANA_ASSET_SYMBOLS.has(symbol.trim().toUpperCase())
}

/**
 * A pool's or a Loop's tokens from its name ("WETH / USDC", "AAVE / GHO", "80/20 WETH/AAVE"): a weighting such as
 * 80/20 is not a token.
 */
export function pairTokens(name: string): string[] {
  return name
    .replace(/\b\d+\s*\/\s*\d+\b/g, " ")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean)
}

/** Whether every token of a pool or Loop name is one of Avana's assets. */
export function isAvanaPair(name: string): boolean {
  const tokens = pairTokens(name)
  return tokens.length >= 2 && tokens.every(isAvanaAsset)
}
