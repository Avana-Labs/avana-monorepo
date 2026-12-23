"use client"

import { useMemo, useState } from "react"
import type { HomeCollateralPool } from "@/app/lib/borrow-system/home-contracts"
import type { CollateralPickerRow } from "@/app/lib/borrow-system/collateral-picker"
import { HomeActionContextBar } from "@/app/components/home/home-action-context-bar"
import { PoolPickerDialog } from "@/app/components/home/pool-picker-dialog"
import { computeHealthFactor } from "@/app/components/home/shared"
import { SwapStyleFieldStack } from "@/app/components/action-page/swap-style-field"
import type { PoolDialogMode } from "@/app/components/home/types"
import { useTranslation } from "@/app/lib/i18n/use-translation"

function poolDialogModeForKind(kind: "supply" | "borrow" | "repay" | "remove" | "claim"): PoolDialogMode {
  if (kind === "repay") return "repay"
  if (kind === "remove") return "remove"
  if (kind === "claim") return "claim"
  return "borrow"
}

export function ActionBorrowContextBar({
  kind,
  pool,
  pools,
  debts,
  rows,
  onPoolChange,
  onPledge,
  browseHref,
  variant = "card",
  workspace = false,
  amountField,
  switchable = true,
  waiting = false,
}: {
  kind: "supply" | "borrow" | "repay" | "remove" | "claim"
  pool: HomeCollateralPool | null
  /** The pools to pick from when no `rows` are given (Pledge lists the supported pools). */
  pools: HomeCollateralPool[]
  debts: Record<string, number>
  /** The wallet's accounts and unpledged LP (`buildCollateralPicker`); when given, the picker lists these only. */
  rows?: readonly CollateralPickerRow[]
  onPoolChange: (poolId: string) => void
  /** Chosen LP in the wallet: open Pledge on that market. */
  onPledge?: (poolId: string) => void
  /** The Borrow list, linked once under the picker's rows. */
  browseHref?: string
  variant?: "card" | "inset"
  workspace?: boolean
  amountField?: React.ReactNode
  /** When false the collateral is fixed (no picker) — e.g. a market detail page
   *  where the action is scoped to the market you're viewing. */
  switchable?: boolean
  /** The form still reads its markets and wallet: no pool yet means not known yet. */
  waiting?: boolean
}) {
  const { t } = useTranslation()
  const [poolDialogOpen, setPoolDialogOpen] = useState(false)
  const poolDialogMode = poolDialogModeForKind(kind)
  // The card names one pool, so it shows that pool's own pledge (as Repay does), not the total across its Spoke.
  // A pool with no pledge of its own whose borrowing rests on the rest of its Spoke shows that shared credit, named so.
  const ownCollateralUsd = pool?.ownCollateralUsd
  const sharedCreditOnly = ownCollateralUsd === 0 && (pool?.collateralUsd ?? 0) > 0
  const shownPool = pool && ownCollateralUsd != null && ownCollateralUsd > 0 ? { ...pool, collateralUsd: ownCollateralUsd } : pool
  const pickerRows = useMemo<readonly CollateralPickerRow[]>(
    () =>
      rows ??
      pools.map((entry) => ({
        pool: entry,
        source: "pledged" as const,
        valueUsd: entry.collateralUsd,
        healthFactor: (debts[entry.id] ?? 0) > 0 ? computeHealthFactor(entry, debts[entry.id] ?? 0) : null,
      })),
    [debts, pools, rows],
  )

  // One collateral card in every state (pool selected or not) so the input does
  // not visibly switch between two different card layouts. HomeActionContextBar
  // handles the null-pool placeholder itself.
  const poolField = (
    <HomeActionContextBar
      pool={shownPool}
      onOpenPool={() => setPoolDialogOpen(true)}
      variant={variant}
      workspace={workspace}
      label={sharedCreditOnly ? t("Shared credit") : t("Collateral")}
      switchable={switchable}
      // Collect shows the card Repay and Remove show: the pool and its $ value, or "0" and "$0.00" before a pick,
      // never an empty box with a label and a button only.
      showValue={kind !== "supply"}
      waiting={waiting}
    />
  )

  return (
    <>
      {variant === "inset" ? (
        <SwapStyleFieldStack>
          {poolField}
          {amountField}
        </SwapStyleFieldStack>
      ) : (
        poolField
      )}

      {switchable ? (
        <PoolPickerDialog
          open={poolDialogOpen}
          onOpenChange={setPoolDialogOpen}
          selectedPoolId={pool?.id ?? ""}
          onSelect={(poolId) => {
            onPoolChange(poolId)
            setPoolDialogOpen(false)
          }}
          onPledge={onPledge}
          mode={poolDialogMode}
          rows={pickerRows}
          browseHref={browseHref}
        />
      ) : null}
    </>
  )
}
