"use client"

import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { loopsOutsideBorrow } from "@/app/portfolio-2/loop-groups"
import { usePortfolioFigures } from "@/app/portfolio-2/use-portfolio-figures"

/**
 * The wallet's figures and position groups from the Portfolio's own hooks: Ask AI's "Your positions" and the
 * Notifications health card read it (moved here from the Ask AI panel, 23 Dec).
 */
export type PositionGroup = { key: string; label: string; count: number; usd: number }
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

export type PositionRow = { key: string; symbol: string; usd: number; side: "borrow" | "supply" }

/** The wallet's figures and positions, from the portfolio's own hooks. */
/** Below half a cent a row reads "$0.00": interest dust left after a full repay is not a position (B1z14). */
export const DUST_USD = 0.005

export function usePositionSummary() {
  const { walletId } = useAvanaIdentity()
  const { heroFigures: figures, figuresPending, lend, borrow, loops, wallet, unpledged, umbrella } = usePortfolioFigures(walletId)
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
  // Loops' debt the Borrow accounts do not hold (the Sandbox's loops), as Borrowed counts it.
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
  // Every position (Josue): debts first, then supplies, each by size.
  const positions = [...byUsd(debts), ...byUsd(supplies)]
  // Josue (16 Dec): four plain rows, not every position. Borrow is the Borrow accounts' value, pledged LPs less their
  // debt, as the Portfolio counts it; Loop is each loop's equity. So the rows add up to Net value: "Borrow · 8 $0.00"
  // summed the debt alone (23 Dec deep dive).
  // Borrow counts the pledged positions, as Portfolio's Borrow tab does: 8 pledged LPs with no Borrow debt read "Borrow · 0".
  // On a chain a loop's NFT and debt sit in its market's Borrow account: they are the Loop row's, not a pledge.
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
    // The wallet's LPs no market holds yet: part of the net value above, so they need a row.
    ...(unpledged.pools.length > 0
      ? [{ key: "lps", label: "Unpledged LPs", count: unpledged.pools.length, usd: sum(unpledged.pools.map((pool) => pool.row.valueUsd)) }]
      : []),
    { key: "lend", label: "Earn", count: supplies.length, usd: sum(supplies.map((row) => row.usd)) },
    { key: "borrow", label: "Borrow", count: pledged.length, usd: borrowValueUsd },
    {
      key: "loop",
      label: "Loop",
      count: loopRows.length,
      usd: sum(loopRows.map((row) => row.position.collateralValueUsd - row.position.debtValueUsd)),
    },
    // The wallet's Umbrella stakes (17 Dec: a 100 GHO stake had no row here).
    { key: "umbrella", label: "Umbrella", count: umbrella.rows.length, usd: umbrella.totalUsd },
  ]
  return { walletId, figures, pending: figuresPending, positions, debts, supplies, groups }
}

