"use client"

import Link from "next/link"
import { Check, X } from "@/app/components/icons"
import { getHealthStatus } from "@/app/lib/home-view-model"
import type { CollateralPickerRow } from "@/app/lib/borrow-system/collateral-picker"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { PairVisual } from "@/app/components/home-workspace-primitives"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { venueIdentity } from "@/app/lib/detail-page/identity-tones"
import { formatLpPoolDetail } from "@/app/lib/lend-system/market-labels"
import { lpPickerLabel } from "@/app/lib/lend-system/lp-picker-label"
import type { PoolDialogMode } from "./types"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
// The Swap "Select a token" picker's shape (Josue, 17 Dec): its 380 px width, on every Home pool picker. The box fits
// its rows up to its cap, then the list scrolls (Josue, 21 Dec: no empty block under the last row).
const PICKER_CONTENT_CLASS =
  "flex max-h-[min(700px,calc(100dvh-64px))] w-[calc(100vw-24px)] max-w-[380px] flex-col gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:rounded-radius-xl"

const SECTION_LABEL_CLASS = "px-3 pb-1 pt-3 text-[14px] font-normal leading-5 text-muted-foreground"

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
  const { exact } = useCurrency()
  const { t } = useTranslation()
  const guest = useTransactAccess() === "guest"

  // One label from the card's pill to the dialog it opens, whatever the action.
  const title = t("Select pool")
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

  const renderRow = (row: CollateralPickerRow) => {
    const { pool } = row
    const isSelected = pool.id === selectedPoolId
    const isWallet = row.source === "wallet"
    const known = row.valueUsd != null
    const hf = row.healthFactor ?? Number.POSITIVE_INFINITY
    const status = getHealthStatus(hf)
    // A pool whose figure is the credit shared across its group (e.g. every Uniswap v2 pool), not LP held in it.
    const sharedCredit = !isWallet && pool.ownCollateralUsd === 0 && pool.collateralUsd > 0
    // Josue (21 Dec): two short lines, never cut. The pair alone, then the venue's logo and the pool's kind and fee
    // tier ("v3 · 0.30%", "80/20 weighted"); the Max LTV is on the review step.
    const label = lpPickerLabel({ name: pool.name, venue: pool.venue, feeTier: pool.category })
    // A pool whose hook sets its fee says so: it read as a second copy of the plain pool of its pair (S7-47).
    const detail = [formatLpPoolDetail(label.detail, t), row.dynamicFee ? t("Dynamic fee") : ""].filter(Boolean).join(" · ")
    const venueLogo = venueIdentity(pool.venue).logoSrc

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
          "flex w-full items-center gap-3 rounded-radius-lg px-3 py-2.5 text-left transition-colors hover:bg-hover",
          isSelected && "bg-field-bottom",
        )}
      >
        <PairVisual visuals={pool.visuals} />
        {/* The names keep their width; the value takes what is left and fits it (S7-98), never cut. */}
        <div className="flex shrink-0 flex-col">
          <span className="whitespace-nowrap text-[15px] font-normal leading-6 text-foreground">{label.pair}</span>
          <span className="flex items-center gap-1.5 whitespace-nowrap text-[13px] leading-5 text-muted-foreground">
            {/* eslint-disable-next-line @next/next/no-img-element -- a tiny local logo in a fixed box, as the venue chips draw it */}
            <img src={venueLogo} alt="" aria-hidden width={14} height={14} className="size-3.5 shrink-0 rounded-full object-contain" />
            {detail}
          </span>
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-end">
          <span
            className="max-w-full whitespace-nowrap font-data text-[15px] font-normal leading-6 tabular-nums"
            // The credit shared across the pool's group, not LP held in it: said on hover, so the row keeps two lines.
            title={sharedCredit ? t("Shared credit") : undefined}
          >
            {/* To the cent, as the token lists beside it state a balance (SM-17: "$10.0K" next to "$999.81"). */}
            {known ? <FitFigure value={exact(row.valueUsd ?? 0)} /> : "—"}
            {sharedCredit ? <span className="sr-only"> {t("Shared credit")}</span> : null}
          </span>
          {/* A wallet LP has no health factor, and its section says where it is: "Pledge" here read as pledged (S7-53). */}
          {isWallet ? null : (
            <span
              className={cn(
                "inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-normal leading-4",
                known ? status.textClass : "text-muted-foreground",
              )}
            >
              {known ? <span className={cn("inline-block size-1.5 rounded-full", status.dotClass)} /> : null}
              {/* The full name, as the action's review rows say it (T12: "HF ∞"). */}
              {t("Health factor")} {!known ? "—" : Number.isFinite(hf) ? hf.toFixed(2) : "∞"}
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
        <div className="flex items-center justify-between px-4 pb-2 pt-4">
          <DialogTitle className="text-[17px] font-medium leading-6 text-foreground">{title}</DialogTitle>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("Close")}
            className="-mr-1 grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
          >
            <X className="size-6" />
          </button>
        </div>

        {/* The list is as tall as its rows, up to the box's cap; then it scrolls. */}
        <div className="min-h-0 overflow-y-auto px-2 pb-2 pt-1">
          {rows.length === 0 && guest ? (
            // Nobody's debt or pledges were read: never "No debt to repay here" to a visitor.
            <p className="px-4 py-10 text-center text-[14px] text-muted-foreground">{t("Connect your wallet")}</p>
          ) : rows.length === 0 && mode === "repay" ? (
            // Nothing borrowed here to repay. Debt held inside a loop is never listed: Loop's Deleverage or Close repays
            // it, so the empty list says so and leads there (Josue, 22 Dec: the bare note read as broken).
            <div className="flex flex-col items-center px-4 pb-6 pt-8 text-center">
              <p className="text-[15px] font-normal leading-6 text-foreground">{t("No debt to repay here")}</p>
              <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{t("Debt inside a loop is repaid from Loop.")}</p>
              <Link
                href="/loop"
                onClick={() => onOpenChange(false)}
                className="mt-4 inline-flex h-9 items-center rounded-full bg-field-bottom px-4 text-[14px] font-normal text-foreground transition-colors hover:bg-hover"
              >
                {t("Go to Loop")}
              </Link>
            </div>
          ) : rows.length === 0 ? (
            <p className="px-4 py-10 text-center text-[14px] text-muted-foreground">{emptyLabel}</p>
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
