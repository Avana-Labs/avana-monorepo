"use client"

import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { loopsOutsideBorrow } from "@/app/portfolio-2/loop-groups"
import { usePortfolioFigures } from "@/app/portfolio-2/use-portfolio-figures"

/**
 * The wallet's figures and position groups from the Portfolio's own hooks: Ask AI's "Your positions" and the
 * Notifications health card read it (moved here from the Ask AI panel).
 */
export type PositionGroup = { key: string; label: string; count: number; usd: number }
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

export type PositionRow = { key: string; symbol: string; usd: number; side: "borrow" | "supply" }

/** The wallet's figures and positions, from the portfolio's own hooks. */
/** Below half a cent a row reads "$0.00": interest dust left after a full repay is not a position (B1z14). */
export const DUST_USD = 0.005

export function usePositionSummary() {
  const { walletId } = useAvanaIdentity()
  const { heroFigures: figures, figuresPending, figuresSettled, lend, borrow, loops, wallet, unpledged, umbrella } = usePortfolioFigures(walletId)
  const sandbox = useIsSandbox()
  const debts: PositionRow[] = borrow.groups.flatMap((group) =>
    group.accounts.flatMap((block) =>
      block.debts
        .filter((debt) => debt.borrowedUsd >= DUST_USD)
        .map((debt, i) => ({
          key: `b:${block.accountId}:${i}`,
          symbol: debt.debtAssetSymbol,
          usd: debt.borrowedUsd,
          side: "borrow" as const,
        })),
    ),
  )
  const withDebt = new Set(
    borrow.groups.flatMap((group) =>
      group.accounts.filter((block) => block.borrowedUsd > 0).map((block) => block.accountId),
    ),
  )
  for (const [i, debt] of loopsOutsideBorrow(loops.rows, withDebt, !sandbox).debts.entries())
    if (debt.usd >= DUST_USD) debts.push({ key: `l:${i}`, symbol: debt.symbol, usd: debt.usd, side: "borrow" })
  const supplies: PositionRow[] = (lend.data?.investments ?? [])
    .filter((item) => item.suppliedUsd >= DUST_USD)
    .map((item) => ({ key: `s:${item.id}`, symbol: item.symbol, usd: item.suppliedUsd, side: "supply" as const }))
  // Debts first (what the health factor hangs on), then the largest supplies.
  const byUsd = (rows: PositionRow[]) => [...rows].sort((a, b) => b.usd - a.usd)
  const positions = [...byUsd(debts), ...byUsd(supplies)]
  const loopCollateral = new Map<string, number>()
  const loopDebt = new Map<string, number>()
  if (!sandbox)
    for (const row of loops.rows) {
      const slug = row.position.marketSlug
      loopCollateral.set(slug, (loopCollateral.get(slug) ?? 0) + Math.max(0, row.position.collateralValueUsd))
      loopDebt.set(slug, (loopDebt.get(slug) ?? 0) + Math.max(0, row.position.debtValueUsd))
    }
  const accounts = borrow.groups.flatMap((group) => group.accounts)
  const pledged = accounts.filter((block) => block.collateralUsd - (loopCollateral.get(block.accountId) ?? 0) >= DUST_USD)
  const borrowValueUsd = sum(
    accounts.map((block) => {
      const debt = sum(block.debts.map((row) => row.borrowedUsd))
      return (
        Math.max(0, block.collateralUsd - (loopCollateral.get(block.accountId) ?? 0)) -
        Math.max(0, debt - (loopDebt.get(block.accountId) ?? 0))
      )
    }),
  )
  const loopRows = loops.rows.filter((row) => row.position.collateralValueUsd >= DUST_USD)
  const groups: PositionGroup[] = [
    { key: "wallet", label: "Wallet", count: wallet.holdings.length, usd: sum(wallet.holdings.map((h) => h.valueUsd)) },
    ...(unpledged.pools.length > 0
      ? [{ key: "lps", label: "Unpledged LPs", count: unpledged.pools.length, usd: sum(unpledged.pools.map((pool) => pool.row.valueUsd)) }]
      : []),
    { key: "lend", label: "Earn", count: supplies.length, usd: sum(supplies.map((row) => row.usd)) },
    { key: "borrow", label: "Borrow", count: pledged.length, usd: borrowValueUsd },
    {
      key: "loop",
      label: "Leverage",
      count: loopRows.length,
      usd: sum(loopRows.map((row) => row.position.collateralValueUsd - row.position.debtValueUsd)),
    },
    { key: "umbrella", label: "Umbrella", count: umbrella.rows.length, usd: umbrella.totalUsd },
  ]
  // The groups are read live (the figures can be a stored copy): until the reads settle they are not yet the wallet's.
  return { walletId, figures, pending: figuresPending, groupsPending: !figuresSettled, positions, debts, supplies, groups }
}

