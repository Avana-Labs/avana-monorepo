/**
 * Aave's own interest rate curves and usage, read once from Aave's API (
 * `api.aave.com/internal/v4/graphql` for Aave V4, `api.v3.aave.com/graphql` for Aave V3 Ethereum). The Sandbox and the
 * test networks' made-up usage price every Hub asset on these, so their rates read like Aave's.
 *
 * How Aave V4 prices a Hub asset (src/hub/AssetInterestRateStrategy.sol, unchanged in our contracts):
 *   borrow APR = base + slopeBelow × usage ÷ optimal                                   (usage ≤ optimal)
 *              = base + slopeBelow + slopeAbove × (usage − optimal) ÷ (1 − optimal)    (usage > optimal)
 *   supply APR = usage × borrow APR × (1 − liquidity fee)
 * Every Spoke drawing the asset pays the Hub's rate; a borrower pays it × (1 + their collateral's risk premium).
 * APYs compound continuously, as Aave's API shows them: e^APR − 1.
 *
 * Source per token: V4 Core Hub where it lends the token, else V4 Plus / Global Dollar, else V3 Ethereum. A token Aave
 * does not lend borrows the curve of its nearest match (`like`).
 */

export type AaveCurve = {
  /** Percent a year at 0% usage. */
  basePct: number
  /** Percent a year added from 0% usage to the kink. */
  slopeBelowPct: number
  /** The kink, percent usage. */
  optimalPct: number
  /** Percent a year added from the kink to 100% usage. */
  slopeAbovePct: number
  /** Share of interest kept by the protocol, percent (Aave V4's liquidity fee, V3's reserve factor). */
  feePct: number
  /** Aave's usage of the token at that read, percent, as its rate reads it: drawn ÷ (drawn + idle liquidity). */
  usagePct: number
  source: string
}

const curve = (
  basePct: number,
  slopeBelowPct: number,
  optimalPct: number,
  slopeAbovePct: number,
  feePct: number,
  usagePct: number,
  source: string,
): AaveCurve => ({ basePct, slopeBelowPct, optimalPct, slopeAbovePct, feePct, usagePct, source })

const USDC = curve(0, 5.1, 92, 20, 10, 84.52, "Aave V4 Core")
const USDT = curve(0, 4.7, 92, 20, 10, 70.92, "Aave V4 Core")
const GHO = curve(0, 4, 90, 30, 10, 90.3, "Aave V4 Core")
const WETH = curve(0, 2.2, 92, 8, 15, 80.36, "Aave V4 Core")
const WBTC = curve(0.25, 4, 80, 60, 20, 0.95, "Aave V4 Core")
const CBBTC = curve(0.25, 4, 80, 60, 20, 0.36, "Aave V4 Core")
const EURC = curve(0, 5.5, 90, 35, 10, 65.13, "Aave V4 Core")
const FRXUSD = curve(0, 4.5, 90, 35, 20, 78.74, "Aave V4 Core")
const USDG = curve(0, 4, 90, 20, 20, 87.74, "Aave V4 Core")
const RLUSD = curve(0, 4, 80, 35, 20, 61.2, "Aave V4 Core")
const USDE = curve(7, 0.25, 90, 30, 25, 1.19, "Aave V4 Plus (usage: Aave V3 Ethereum)")
const DAI = curve(0, 5, 92, 35, 30, 75.57, "Aave V3 Ethereum")
const USDS = curve(5.5, 0.75, 92, 35, 25, 9.56, "Aave V3 Ethereum")
const CRVUSD = curve(0, 5.5, 80, 50, 10, 43.08, "Aave V3 Ethereum (fee: like USDC)")
const WSTETH = curve(0, 0.55, 90, 40, 50, 57.39, "Aave V3 Ethereum Lido")
const LINK = curve(0, 7, 45, 300, 50, 3.71, "Aave V3 Ethereum")
const UNI = curve(0, 7, 45, 300, 50, 1.33, "Aave V3 Ethereum (fee: like LINK)")
const LDO = curve(0, 7, 45, 300, 20, 3.62, "Aave V3 Ethereum")
const BAL = curve(20, 15, 45, 40, 20, 10.88, "Aave V3 Ethereum")
const CRV = curve(3, 10, 45, 150, 50, 33.18, "Aave V3 Ethereum (fee: like LINK)")
const PAXG = curve(0, 3, 60, 20, 50, 15.22, "Aave V4 Global Dollar")

const like = (of: AaveCurve, name: string): AaveCurve => ({ ...of, source: `${of.source}, as ${name}` })

const CURVES: Readonly<Record<string, AaveCurve>> = {
  USDC,
  USDT,
  GHO,
  ETH: WETH,
  WETH,
  WBTC,
  BTC: like(WBTC, "WBTC"),
  CBBTC,
  TBTC: like(WBTC, "WBTC"),
  LBTC: like(WBTC, "WBTC"),
  EURC,
  FRXUSD,
  USDG,
  RLUSD,
  USDE,
  DAI,
  USDS,
  CRVUSD,
  WSTETH,
  STETH: like(WSTETH, "wstETH"),
  CBETH: like(WSTETH, "wstETH"),
  RETH: like(WSTETH, "wstETH"),
  WEETH: like(WSTETH, "wstETH"),
  RSETH: like(WSTETH, "wstETH"),
  LINK,
  UNI,
  LDO,
  BAL,
  CRV,
  AAVE: like(UNI, "UNI"),
  GNO: like(LDO, "LDO"),
  AERO: like(LDO, "LDO"),
  ARB: like(LDO, "LDO"),
  OP: like(LDO, "LDO"),
  NVDA: like(PAXG, "PAXG"),
  SPCX: like(PAXG, "PAXG"),
  AAPL: like(PAXG, "PAXG"),
  META: like(PAXG, "PAXG"),
  GOOGL: like(PAXG, "PAXG"),
  TSLA: like(PAXG, "PAXG"),
  PAXG,
  XAUT: like(PAXG, "PAXG"),
  SOL: like(WETH, "WETH"),
  WSOL: like(WETH, "WETH"),
  JITOSOL: like(WSTETH, "wstETH"),
  MSOL: like(WSTETH, "wstETH"),
  JUPSOL: like(WSTETH, "wstETH"),
}

const STABLE_SYMBOLS = /USD|DAI|GHO|EUR/i
const BTC_SYMBOLS = /BTC/i
const ETH_SYMBOLS = /ETH/i

const GOLD_AND_STOCKS = new Set(["PAXG", "XAUT", "NVDA", "SPCX", "AAPL", "META", "GOOGL", "TSLA"])

/** The lowest supply APY a token shows: 1.5% for BTC, ETH, SOL, gold and stocks, 2.4% for the rest. */
function liftedSupplyApyPct(key: string): number {
  if (BTC_SYMBOLS.test(key) || GOLD_AND_STOCKS.has(key)) return 1.5
  if (ETH_SYMBOLS.test(key) || /SOL$/.test(key)) return 1.5
  return 2.4
}

/** Aave's usage, raised along its curve where it pays less than the token's lowest supply APY. */
function shownUsagePct(c: AaveCurve, key: string): number {
  const target = liftedSupplyApyPct(key)
  if (curveSupplyApyPct(c, c.usagePct) >= target) return c.usagePct
  let lo = c.usagePct
  let hi = 99
  for (let step = 0; step < 50; step += 1) {
    const mid = (lo + hi) / 2
    if (curveSupplyApyPct(c, mid) < target) lo = mid
    else hi = mid
  }
  // Up, so rounding never leaves it under the figure.
  return Math.ceil(hi * 100) / 100
}

export function aaveCurveOf(symbol: string | undefined): AaveCurve {
  const key = (symbol ?? "").trim().toUpperCase()
  const c = CURVES[key] ??
    (STABLE_SYMBOLS.test(key)
      ? like(USDC, "USDC")
      : BTC_SYMBOLS.test(key)
        ? like(WBTC, "WBTC")
        : ETH_SYMBOLS.test(key)
          ? like(WSTETH, "wstETH")
          : like(LDO, "LDO"))
  const usagePct = shownUsagePct(c, key)
  return usagePct === c.usagePct ? c : { ...c, usagePct, source: `${c.source}; usage raised from Aave's ${c.usagePct}%` }
}

/** Borrow APR (percent) at `usagePct` on `c`, as AssetInterestRateStrategy.calculateInterestRate prices it. */
export function curveBorrowAprPct(c: AaveCurve, usagePct: number): number {
  const u = Math.min(100, Math.max(0, usagePct)) / 100
  const optimal = c.optimalPct / 100
  if (u <= optimal) return c.basePct + (c.slopeBelowPct * u) / optimal
  return c.basePct + c.slopeBelowPct + (c.slopeAbovePct * (u - optimal)) / (1 - optimal)
}

/** APR (percent) as the APY of continuous compounding (percent), as Aave's API and our chain reads show it. */
export function aprToApyPct(aprPct: number): number {
  return Math.expm1(aprPct / 100) * 100
}

/** Supply APY (percent) of a Hub asset at `usagePct` paying `borrowAprPct`, less the fee. */
export function curveSupplyApyPct(c: AaveCurve, usagePct: number, borrowAprPct = curveBorrowAprPct(c, usagePct)): number {
  const u = Math.min(100, Math.max(0, usagePct)) / 100
  return aprToApyPct(u * borrowAprPct * (1 - c.feePct / 100))
}

export function aaveReferenceRates(symbol: string | undefined): {
  curve: AaveCurve
  usagePct: number
  borrowAprPct: number
  supplyApyPct: number
} {
  const c = aaveCurveOf(symbol)
  const borrowAprPct = curveBorrowAprPct(c, c.usagePct)
  return { curve: c, usagePct: c.usagePct, borrowAprPct, supplyApyPct: curveSupplyApyPct(c, c.usagePct, borrowAprPct) }
}
