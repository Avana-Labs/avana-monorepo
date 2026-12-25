// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/**
 * Ask AI's chain market rows with the rates their pages show (Sepolia's Spokes were quoted as
 * "4.90% APR" while the Borrow list showed 5.02% APY with a green "+X%", and Earn rows had no premium at all).
 *
 * The figures follow the app's own rules, so an answer never disagrees with the page beside it:
 * - a borrow APR is quoted as an APY, compounded continuously (webapp `aprToApyPct`), rounded once to the cent shown,
 *   and the premium is the difference of the two rounded rates (webapp `borrowApyFigures`);
 * - a Borrow Spoke row with no collateral named carries the base APY and the Borrow list's premium range: the lowest
 *   and highest "+X%" across its Spoke's collaterals (webapp `premiumApyRange`, `selectBorrowableAssets`), or one
 *   figure when they are all the same;
 * - a collateral (pool) row names each debt asset its Spoke lends, at the base APY and that collateral's exact "+X%"
 *   (webapp `collateralPremiumApyPct`): APY(base × (1 + its risk)) less APY(base), each rounded to the cent;
 * - an Earn row's premium is its `riskPremiumApyPct`, the green "+X%" under the Earn list's APY.
 * webapp/app/ask/__tests__/chain-market-rates.test.ts checks these against the Borrow list's selector.
 */
export type RatedRow = {
  readonly scope: string
  readonly slug: string
  readonly symbol?: string
  readonly chainId?: number
  readonly spokeId?: string
  readonly borrowAprPct?: number
  readonly premiumBps?: number
  readonly riskPremiumApyPct?: number
}

export type CollateralBorrowRate = { symbol: string; borrowApyPct: number; riskPremiumPct?: number }

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const toCents = (pct: number) => Math.round(pct * 100) / 100
const aprToApyPct = (aprPct: number) => Math.expm1(aprPct / 100) * 100

export function borrowApyParts(totalAprPct: number, premiumAprPct = 0): { apyPct: number; premiumApyPct: number } {
  const premium = finite(premiumAprPct) ? Math.max(0, premiumAprPct) : 0
  const apyPct = toCents(aprToApyPct(totalAprPct))
  return { apyPct, premiumApyPct: toCents(apyPct - toCents(aprToApyPct(totalAprPct - premium))) }
}

const shownPremium = (pct: number | undefined) => (finite(pct) && pct >= 0.005 ? { riskPremiumPct: toCents(pct) } : {})

function sameSpoke(a: RatedRow, b: RatedRow) {
  if (a.spokeId && b.spokeId) return a.spokeId.toLowerCase() === b.spokeId.toLowerCase()
  return a.chainId !== undefined && a.chainId === b.chainId
}

export function collateralPremiumApyPct(baseAprPct: number, premiumBps: number): number {
  if (!finite(baseAprPct) || !(baseAprPct > 0) || !finite(premiumBps) || !(premiumBps > 0)) return 0
  const premiumAprPct = (baseAprPct * premiumBps) / 10_000
  return borrowApyParts(baseAprPct + premiumAprPct, premiumAprPct).premiumApyPct
}

function spokePremium(asset: RatedRow, all: readonly RatedRow[]) {
  const figures = all
    .filter((row) => row.scope === "pool" && sameSpoke(asset, row) && finite(row.premiumBps) && row.premiumBps > 0)
    .map((row) => collateralPremiumApyPct(asset.borrowAprPct!, row.premiumBps!))
  if (!figures.length) return {}
  const [minPct, maxPct] = [Math.min(...figures), Math.max(...figures)]
  if (maxPct < 0.005) return {}
  return maxPct - minPct < 0.005 ? shownPremium(maxPct) : { riskPremiumMinPct: minPct, riskPremiumMaxPct: maxPct }
}

export function withPageRates<R extends RatedRow>(rows: readonly R[], all: readonly RatedRow[]): R[] {
  return rows.map((row) => {
    if (row.scope === "lend") return { ...row, ...shownPremium(row.riskPremiumApyPct) }
    if (row.scope === "asset" && finite(row.borrowAprPct)) {
      const { borrowAprPct: _apr, ...rest } = row
      return { ...rest, borrowApyPct: borrowApyParts(row.borrowAprPct).apyPct, ...spokePremium(row, all) } as unknown as R
    }
    if (row.scope === "pool") {
      const premiumBps = finite(row.premiumBps) ? row.premiumBps : 0
      const borrowRates: CollateralBorrowRate[] = all
        .filter((asset) => asset.scope === "asset" && finite(asset.borrowAprPct) && sameSpoke(asset, row))
        .slice(0, 12)
        .map((asset) => ({
          symbol: asset.symbol ?? asset.slug,
          borrowApyPct: borrowApyParts(asset.borrowAprPct!).apyPct,
          ...shownPremium(collateralPremiumApyPct(asset.borrowAprPct!, premiumBps)),
        }))
      // A pool's own borrowAprPct is its headline reserve's total rate: the per-asset rates take its place. Its supplyApyPct is the LP's fee APR (24 h), quoted as an APY and named as such so it is never read as a deposit APY.
      const { borrowAprPct: _apr, supplyApyPct, ...rest } = row as R & { supplyApyPct?: number }
      return {
        ...rest,
        ...(finite(supplyApyPct) ? { lpFeeApyPct: Math.expm1(supplyApyPct / 100) * 100 } : {}),
        ...(borrowRates.length ? { borrowRates } : {}),
      } as unknown as R
    }
    return row
  })
}
