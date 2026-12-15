"use client"

import Link from "next/link"
import { Check } from "@/app/components/icons"
import { getHealthStatus, type HomeCollateralPool } from "@/app/lib/home-view-model"
import type { CollateralPickerRow } from "@/app/lib/borrow-system/collateral-picker"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { PairVisual } from "@/app/components/home-workspace-primitives"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import type { PoolDialogMode } from "./types"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"

// Mirror the search-command popup exactly so the pickers share its look/feel.
const PICKER_CONTENT_CLASS =
  "flex max-h-[min(620px,calc(100dvh-96px))] w-full max-w-[600px] flex-col gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:w-[calc(100vw-24px)] sm:max-w-[600px] sm:rounded-radius-xl [&>button]:right-3.5 [&>button]:top-3.5 [&>button]:rounded-full"

const SECTION_LABEL_CLASS = "px-5 pb-1 pt-3 text-[12px] font-normal leading-4 text-muted-foreground"

/**
 * The collateral or position picker of a Borrow action. It lists only what the wallet holds: its accounts first,
 * each with its figure and health factor, then (Borrow) "In your wallet", the LP it holds unpledged, which leads to
 * Pledge. A market the wallet holds nothing in is never listed; "Browse all markets" opens the Borrow list instead.
 */
export function PoolPickerDialog({
  open,
  onOpenChange,
  selectedPoolId,
  onSelect,
  onPledge,
  mode,
  rows,
  browseHref,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedPoolId: string
  onSelect: (poolId: string) => void
  /** A row of LP in the wallet: pledge it (Borrow's picker). */
  onPledge?: (poolId: string) => void
  mode: PoolDialogMode
  rows: readonly CollateralPickerRow[]
  /** The Borrow list, linked once under the rows. */
  browseHref?: string
}) {
  const { compact } = useCurrency()
  const { t } = useTranslation()

  const title =
    mode === "repay"
      ? t("Select debt position")
      : mode === "remove"
        ? t("Select collateral position")
        : t("Choose collateral")
  const emptyLabel =
    mode === "repay"
      ? t(STATUS_LINES.pickerNoDebt)
      : mode === "remove"
        ? t(STATUS_LINES.pickerNoCollateral)
        : mode === "claim"
          ? t(STATUS_LINES.noFees)
          : t(STATUS_LINES.noLp)
  const pledged = rows.filter((row) => row.source === "pledged")
  const inWallet = rows.filter((row) => row.source === "wallet")
  // Headers only when both kinds of row are listed.
  const grouped = pledged.length > 0 && inWallet.length > 0

  // Rows with the same pair ("USDC / USDT" three times: a v3 and two v4 LPs) say which is which (#43).
  const nameCounts = new Map<string, number>()
  for (const row of rows) nameCounts.set(row.pool.name, (nameCounts.get(row.pool.name) ?? 0) + 1)
  const tellApart = (pool: HomeCollateralPool) => {
    if ((nameCounts.get(pool.name) ?? 0) < 2) return ""
    const tail = pool.id.split(/[:/]/).filter(Boolean).slice(-1)[0] ?? pool.id
    return ` · ${pool.category ? `${pool.category} · ` : ""}#${tail.length > 10 ? tail.slice(-6) : tail}`
  }

  const renderRow = (row: CollateralPickerRow) => {
    const { pool } = row
    const isSelected = pool.id === selectedPoolId
    const isWallet = row.source === "wallet"
    const known = row.valueUsd != null
    const hf = row.healthFactor ?? Number.POSITIVE_INFINITY
    const status = getHealthStatus(hf)
    // A pool whose figure is the credit shared across its group (e.g. every Uniswap v2 pool), not LP held in it.
    const sharedCredit = !isWallet && pool.ownCollateralUsd === 0 && pool.collateralUsd > 0

    return (
      <button
        key={`${row.source}:${pool.id}`}
        type="button"
        onClick={() => {
          if (isWallet) onPledge?.(pool.id)
          else onSelect(pool.id)
          onOpenChange(false)
        }}
        className={cn(
          "flex w-full items-center gap-4 px-5 py-2.5 text-left transition-colors hover:bg-hover",
          isSelected && "bg-surface-inset",
        )}
      >
        <PairVisual visuals={pool.visuals} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[14px] font-normal leading-5 text-foreground">{pool.name}</span>
          <span className="text-[12px] leading-4 text-muted-foreground">
            {pool.venue}
            {tellApart(pool)} · {t("Max LTV")} {pool.maxLtv}%
          </span>
        </div>
        <div className="flex flex-col items-end">
          <span className="font-data text-[13px] font-normal tabular-nums">
            {known ? compact(row.valueUsd ?? 0) : "—"}
          </span>
          {sharedCredit ? (
            <span className="text-[11px] leading-4 text-muted-foreground">{t("Shared credit")}</span>
          ) : null}
          {isWallet ? (
            <span className="text-[11px] font-normal leading-4 text-muted-foreground">{t("Pledge")}</span>
          ) : (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[11px] font-normal leading-4",
                known ? status.textClass : "text-muted-foreground",
              )}
            >
              {known ? <span className={cn("inline-block size-1.5 rounded-full", status.dotClass)} /> : null}
              {t("HF")} {!known ? "—" : Number.isFinite(hf) ? hf.toFixed(2) : "∞"}
            </span>
          )}
        </div>
        {isSelected ? <Check className="ml-1 h-3.5 w-3.5 text-foreground" /> : null}
      </button>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={PICKER_CONTENT_CLASS}>
        <DialogHeader className="border-b border-border px-5 pb-3 pt-4 text-left">
          <DialogTitle className="text-[14px] font-normal leading-5">{title}</DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto py-1.5">
          {rows.length === 0 ? (
            <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">{emptyLabel}</p>
          ) : null}
          {grouped ? <p className={SECTION_LABEL_CLASS}>{t("Pledged positions")}</p> : null}
          {pledged.map(renderRow)}
          {inWallet.length > 0 ? <p className={SECTION_LABEL_CLASS}>{t("In your wallet")}</p> : null}
          {inWallet.map(renderRow)}
        </div>

        {browseHref ? (
          <Link
            href={browseHref}
            onClick={() => onOpenChange(false)}
            className="block border-t border-border px-5 py-3 text-[13px] font-normal leading-5 text-foreground transition-colors hover:bg-hover"
          >
            {t("Browse all markets")}
          </Link>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
