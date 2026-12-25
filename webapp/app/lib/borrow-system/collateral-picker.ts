import type { HomeCollateralPool } from "@/app/lib/borrow-system/home-contracts"
import type { DebtRowContext, SupplyRowContext } from "@/app/lib/data/borrow-position-types"

export type CollateralPickerKind = "borrow" | "repay" | "remove" | "claim"

export type CollateralPickerRow = {
  pool: HomeCollateralPool
  source: "pledged" | "wallet"
  valueUsd: number | null
  /** The account's health factor: infinite (or null) without debt, null when it cannot be read. */
  healthFactor: number | null
  /** The pool's hook sets its fee, so it has no tier to tell it from the plain pool of the same pair. */
  dynamicFee?: boolean
}

export type CollateralPicker = {
  rows: CollateralPickerRow[]
  /** The wallet's largest account the action acts on; null when it has none. Never a market it holds nothing in. */
  defaultId: string | null
  holds: (marketId: string) => boolean
}

const byValue = (a: CollateralPickerRow, b: CollateralPickerRow) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1)

function unpledgedPool(pool: HomeCollateralPool): HomeCollateralPool {
  return { ...pool, collateralUsd: 0, ownCollateralUsd: 0, borrowPowerUsd: 0, liquidationUsd: 0 }
}

/** What a Borrow action's collateral picker lists, from the wallet's accounts as Portfolio reads them (`useWalletBorrowAccounts`): - Borrow: the pledged accounts, largest collateral first, each with its value and health factor; then "In your wallet", the LP the wallet holds in markets it has not pledged in (choosing one leads to Pledge). - Remove: the pledged accounts, largest first. - Collect fees: the pledged accounts with fees to collect, most fees first. - Repay: the accounts that owe, largest debt first. */
export function buildCollateralPicker({
  kind,
  supplies,
  debts,
  walletLpUsd = {},
  feesUsd = {},
  catalog = [],
  marketIds,
  dynamicFeeIds,
}: {
  kind: CollateralPickerKind
  supplies: readonly SupplyRowContext[]
  debts: readonly DebtRowContext[]
  walletLpUsd?: Readonly<Record<string, number>>
  feesUsd?: Readonly<Record<string, number>>
  catalog?: readonly HomeCollateralPool[]
  marketIds?: readonly string[]
  /** The markets whose pool's hook sets the fee. */
  dynamicFeeIds?: ReadonlySet<string>
}): CollateralPicker {
  const poolFee = (id: string) => (dynamicFeeIds?.has(id) ? { dynamicFee: true } : {})
  const allowed = marketIds ? new Set(marketIds) : null
  const inScope = (id: string) => !allowed || allowed.has(id)

  // An account whose price cannot be read still holds collateral: it stays, its figures unknown, never $0.
  const pledged = new Map<string, SupplyRowContext>()
  for (const supply of supplies) {
    if (!inScope(supply.pool.id)) continue
    if (supply.priceUnavailable || supply.pool.collateralUsd > 0) pledged.set(supply.pool.id, supply)
  }
  const pledgedRows = [...pledged.values()]
    .map(
      (supply): CollateralPickerRow => ({
        pool: supply.pool,
        source: "pledged",
        valueUsd: supply.priceUnavailable ? null : supply.pool.collateralUsd,
        healthFactor: supply.priceUnavailable ? null : supply.healthFactor,
        ...poolFee(supply.pool.id),
      }),
    )
    .sort(byValue)
  const largestPledged = pledgedRows[0]?.pool.id ?? null

  if (kind === "repay") {
    const owed = new Map<string, CollateralPickerRow>()
    for (const debt of debts) {
      if (!(debt.borrowedUsd > 0) || !inScope(debt.pool.id)) continue
      const current = owed.get(debt.pool.id)
      owed.set(debt.pool.id, {
        pool: pledged.get(debt.pool.id)?.pool ?? debt.pool,
        source: "pledged",
        valueUsd: (current?.valueUsd ?? 0) + debt.borrowedUsd,
        healthFactor: current?.healthFactor ?? debt.healthFactor,
        ...poolFee(debt.pool.id),
      })
    }
    const rows = [...owed.values()].sort(byValue)
    return { rows, defaultId: rows[0]?.pool.id ?? null, holds: (id) => owed.has(id) }
  }

  if (kind === "claim") {
    // Every pledged pool is listed, its fees as its figure (0 until they accrue): "No fees yet" over a wallet with pledged LP read as if it held none.
    const rows = pledgedRows
      .map((row) => ({ ...row, valueUsd: feesUsd[row.pool.id] ?? 0 }))
      .sort(byValue)
    return {
      rows,
      defaultId: rows.find((row) => (row.valueUsd ?? 0) > 0)?.pool.id ?? largestPledged,
      holds: (id) => pledged.has(id) || (inScope(id) && (feesUsd[id] ?? 0) > 0),
    }
  }

  if (kind === "remove") {
    return { rows: pledgedRows, defaultId: largestPledged, holds: (id) => pledged.has(id) }
  }

  const catalogById = new Map(catalog.map((pool) => [pool.id, pool]))
  const walletRows = Object.entries(walletLpUsd)
    .flatMap(([marketId, usd]): CollateralPickerRow[] => {
      const pool = catalogById.get(marketId)
      if (!pool || !(usd > 0) || pledged.has(marketId) || !inScope(marketId)) return []
      return [{ pool: unpledgedPool(pool), source: "wallet", valueUsd: usd, healthFactor: null, ...poolFee(marketId) }]
    })
    .sort(byValue)
  const inWallet = new Set(walletRows.map((row) => row.pool.id))
  return {
    rows: [...pledgedRows, ...walletRows],
    defaultId: largestPledged,
    holds: (id) => pledged.has(id) || inWallet.has(id),
  }
}

/** The wallet's unpledged LP by market, in USD, from the account's 6-decimal balances. */
export function walletLpUsdByMarket(balancesUsd6: Readonly<Record<string, bigint>> | undefined): Record<string, number> {
  const usd: Record<string, number> = {}
  for (const [marketId, value] of Object.entries(balancesUsd6 ?? {})) {
    if (value > 0n) usd[marketId] = Number(value) / 1e6
  }
  return usd
}
