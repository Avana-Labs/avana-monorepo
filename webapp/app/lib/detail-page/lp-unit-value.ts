/** One vault token's market value: the token amounts behind 10^decimals of liquidity at these prices, within the band. */
export function lpUnitValueUsd(
  unit: { decimals: number; tokenDecimals: readonly number[]; tickLower: number; tickUpper: number },
  price0: number,
  price1: number,
): number | null {
  const [d0, d1] = unit.tokenDecimals
  if (d0 == null || d1 == null || !(price0 > 0) || !(price1 > 0)) return null
  const liquidity = 10 ** unit.decimals
  const lower = 1.0001 ** (unit.tickLower / 2)
  const upper = 1.0001 ** (unit.tickUpper / 2)
  const sqrtPrice = Math.min(upper, Math.max(lower, Math.sqrt((price0 / price1) * 10 ** (d1 - d0))))
  const amount0 = liquidity * (1 / sqrtPrice - 1 / upper)
  const amount1 = liquidity * (sqrtPrice - lower)
  const value = (amount0 / 10 ** d0) * price0 + (amount1 / 10 ** d1) * price1
  return Number.isFinite(value) && value > 0 ? value : null
}
