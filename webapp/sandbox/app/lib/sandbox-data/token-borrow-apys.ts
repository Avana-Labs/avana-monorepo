/**
 * Sandbox: each token's borrow APY, as the Sandbox Loop markets list it: its Hub's rate on Aave's own curve at Aave's
 * usage of the token (`app/lib/rates/aave-reference`), compounded. Kept light (its one import has no imports) so the
 * preview figures of a young market (app/lib/preview-series) read the same rates without loading the Sandbox Loop
 * catalog.
 */
import { aaveReferenceRates, aprToApyPct } from "@/app/lib/rates/aave-reference"

const TOKENS = [
  "ETH",
  "stETH",
  "wstETH",
  "rETH",
  "cbETH",
  "USDC",
  "USDT",
  "DAI",
  "GHO",
  "crvUSD",
  "EURC",
  "WBTC",
  "cbBTC",
  "AAVE",
  "UNI",
  "CRV",
] as const

export type SandboxBorrowToken = (typeof TOKENS)[number]

export const SANDBOX_TOKEN_BORROW_APY: Readonly<Record<SandboxBorrowToken, string>> = Object.fromEntries(
  TOKENS.map((token) => [token, `${aprToApyPct(aaveReferenceRates(token).borrowAprPct).toFixed(2)}%`]),
) as Record<SandboxBorrowToken, string>

/** A token's Sandbox borrow APY as a fraction (0.048 = 4.8%); WETH reads ETH's. Null when the token is not listed. */
export function sandboxTokenBorrowApy(symbol: string): number | null {
  const key = symbol.toUpperCase() === "WETH" ? "ETH" : symbol
  const listed = Object.entries(SANDBOX_TOKEN_BORROW_APY).find(([token]) => token.toUpperCase() === key.toUpperCase())
  const value = listed ? Number.parseFloat(listed[1]) : Number.NaN
  return Number.isFinite(value) ? value / 100 : null
}
