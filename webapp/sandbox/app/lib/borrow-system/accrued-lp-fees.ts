const YEAR_MS = 365 * 24 * 60 * 60 * 1000

/** LP trading fees earned on a pledged position: value × fee APR × time held, rounded down to cents. */
export function accruedLpFeesUsd(pledgedUsd: number, feeApy: number, sinceMs: number, nowMs: number): number {
  if (!(pledgedUsd > 0) || !(feeApy > 0) || !Number.isFinite(sinceMs) || nowMs <= sinceMs) return 0
  return Math.floor(pledgedUsd * feeApy * ((nowMs - sinceMs) / YEAR_MS) * 100) / 100
}
