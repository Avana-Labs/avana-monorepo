/**
 * Sandbox: each collateral market's Aave V4 collateral risk (bps of the drawn rate), on Aave's own scale (Josue, 22 Dec:
 * "Aave-like"). A borrower pays the Hub rate × (1 + this ÷ 10,000). The snapshot's `premiumBps` (pools, Loop markets,
 * and each Spoke asset's debt-weighted mean of its pools) was written from this table; `collateral-risk.test.ts` keeps
 * them equal. Sepolia reads the chain's own `collateralRisk` instead.
 *
 * Stable pairs 10% (12% with GHO or USDe); Loop stable 12% (15%); ETH LSTs and cbBTC / WBTC 15%, rETH 18%, tBTC / LBTC
 * 20%; ETH with a dollar 25%, BTC with a dollar or ETH 30%; Uniswap v2 full range 30–35%; LINK 40%, other governance
 * tokens and 80/20 pools 45%, AAVE 50%; anything else (memecoins, the SOL ecosystem, tokenized stocks) 50%.
 */

const DOLLARS = new Set([
  "USDC", "USDT", "DAI", "SDAI", "USDS", "FRAX", "FRXUSD", "CRVUSD", "EURC", "USD+", "PYUSD", "USDG", "JUPUSD", "RLUSD",
  "GHO", "USDE",
])
const DOLLARS_PLUS = new Set(["GHO", "USDE"])
const ETH = new Set(["ETH", "WETH"])
const ETH_LST = new Set(["STETH", "WSTETH", "CBETH", "WEETH", "RETH"])
const BTC = new Set(["WBTC", "BTC", "CBBTC"])
const BTC_THIN = new Set(["TBTC", "LBTC"])
const GOVERNANCE: Readonly<Record<string, number>> = { LINK: 4000, AAVE: 5000 }
const OTHER_GOVERNANCE = new Set(["UNI", "BAL", "GNO", "AURA", "CRV", "LDO", "AERO", "COMP", "MKR", "SNX", "ARB", "OP", "SKY"])

/** The collateral risk (bps) of a market on `symbols`; `fullRange` for a Uniswap v2 pool, `loop` for a Loop market. */
export function sandboxCollateralRiskBps(
  symbols: readonly string[],
  options: { fullRange?: boolean; loop?: boolean } = {},
): number {
  const tokens = symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean)
  const all = (set: ReadonlySet<string>) => tokens.length > 0 && tokens.every((token) => set.has(token))
  const any = (set: ReadonlySet<string>) => tokens.some((token) => set.has(token))
  const isEth = (token: string) => ETH.has(token) || ETH_LST.has(token)
  const isBtc = (token: string) => BTC.has(token) || BTC_THIN.has(token)
  const governance = tokens.map((token) => GOVERNANCE[token] ?? (OTHER_GOVERNANCE.has(token) ? 4500 : 0))
  if (governance.some((bps) => bps > 0)) return Math.max(...governance)
  if (all(DOLLARS)) return options.loop ? (any(DOLLARS_PLUS) ? 1500 : 1200) : any(DOLLARS_PLUS) ? 1200 : 1000
  if (tokens.every(isEth)) return tokens.includes("RETH") ? 1800 : 1500
  if (tokens.every(isBtc)) return any(BTC_THIN) ? 2000 : 1500
  const eth = tokens.some(isEth)
  const btc = tokens.some(isBtc)
  const dollar = any(DOLLARS)
  if (eth && btc) return 3000
  if (eth && dollar) return options.fullRange ? (tokens.includes("USDT") ? 3000 : 3500) : 2500
  if (btc && dollar) return options.fullRange ? 3500 : 3000
  return 5000
}
