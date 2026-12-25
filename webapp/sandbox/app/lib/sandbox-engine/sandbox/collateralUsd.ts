export const TOKEN_WAD = 10n ** 18n

/**
 * USD value of an 18-decimal token notional at `priceUsd` (JS float USD/token). Returns 0 for a
 * non-positive/non-finite price or amount — callers decide whether that is an error.
 */
export function tokenNotionalToUsd(raw18: bigint, priceUsd: number): number {
  if (raw18 <= 0n || !Number.isFinite(priceUsd) || priceUsd <= 0) return 0
  const priceUsd6 = BigInt(Math.round(priceUsd * 1_000_000))
  const valueUsd6 = (raw18 * priceUsd6) / TOKEN_WAD
  return Number(valueUsd6) / 1_000_000
}
