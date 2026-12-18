/**
 * Sandbox: each token's borrow APY, as the Sandbox Loop markets list it. Kept on its own (no imports) so the preview
 * figures of a young market (app/lib/preview-series) read the same rates without loading the Sandbox Loop catalog.
 */
export const SANDBOX_TOKEN_BORROW_APY = {
  ETH: "4.00%",
  stETH: "3.40%",
  wstETH: "3.40%",
  rETH: "3.50%",
  cbETH: "3.60%",
  USDC: "5.20%",
  USDT: "4.80%",
  DAI: "5.70%",
  GHO: "3.90%",
  crvUSD: "4.40%",
  EURC: "4.10%",
  WBTC: "3.70%",
  cbBTC: "3.90%",
  AAVE: "4.50%",
  UNI: "4.20%",
  CRV: "5.10%",
} as const

/** A token's Sandbox borrow APY as a fraction (0.048 = 4.8%); WETH reads ETH's. Null when the token is not listed. */
export function sandboxTokenBorrowApy(symbol: string): number | null {
  const key = symbol.toUpperCase() === "WETH" ? "ETH" : symbol
  const listed = Object.entries(SANDBOX_TOKEN_BORROW_APY).find(([token]) => token.toUpperCase() === key.toUpperCase())
  const value = listed ? Number.parseFloat(listed[1]) : Number.NaN
  return Number.isFinite(value) ? value / 100 : null
}
