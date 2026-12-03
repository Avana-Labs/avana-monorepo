import type { HomeCollateralPool } from "@/app/lib/data/borrow-domain"

export type DebtRowContext = {
  id?: string
  pool: HomeCollateralPool
  /** Venue-scoped borrow asset id (e.g. `bal-stable:gho`) — links the row to its asset detail page. */
  debtAssetId?: string
  debtAssetSymbol: string
  borrowedUsd: number
  liquidationThresholdUsd: number
  healthFactor: number | null
  borrowApr: number
  accruedInterestUsd: number
  interestKnown?: boolean
  dailyInterestUsd: number
}

export type SupplyRowContext = {
  pool: HomeCollateralPool
  borrowedUsd: number
  remainingBorrowPowerUsd: number
  liquidationThresholdUsd: number
  healthFactor: number | null
  pairApr: number
  feesUsd: number
  feesLabel: string
  /** The account could not be read (a price feed it depends on fails): its figures are unknown, never $0. */
  priceUnavailable?: boolean
}
