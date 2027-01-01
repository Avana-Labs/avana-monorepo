"use client"

import Link from "next/link"
import { useRef } from "react"
import { Check, X } from "@/app/components/icons"
import { formatHealthFactor, getHealthStatus } from "@/app/lib/home-view-model"
import type { CollateralPickerRow } from "@/app/lib/borrow-system/collateral-picker"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { PairVisual } from "@/app/components/home-workspace-primitives"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { venueIdentity } from "@/app/lib/detail-page/identity-tones"
import { formatLpPoolDetail } from "@/app/lib/lend-system/market-labels"
import { lpPickerLabel } from "@/app/lib/lend-system/lp-picker-label"
import { usePoolRangeKey } from "@/app/lib/lend-system/use-pool-range"
import type { PoolDialogMode } from "./types"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
const PICKER_CONTENT_CLASS =
  "flex max-h-[min(700px,calc(100dvh-64px))] w-[calc(100vw-24px)] max-w-[380px] flex-col gap-0 overflow-hidden rounded-radius-xl border-border bg-background p-0 shadow-[0_24px_80px_rgba(15,23,42,0.22)] sm:rounded-radius-xl"

const SECTION_LABEL_CLASS = "px-3 pb-1 pt-3 text-[14px] font-normal leading-5 text-muted-foreground"

/** It lists only what the wallet holds: its accounts first, each with its figure and health factor, then (Borrow) "In your wallet", the LP it holds unpledged, which leads to Pledge. */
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
  onPledge?: (poolId: string) => void
  mode: PoolDialogMode
  rows: readonly CollateralPickerRow[]
  browseHref?: string
}) {
  const { exact } = useCurrency()
  const rangeOf = usePoolRangeKey(open)
  const { t } = useTranslation()
  const guest = useTransactAccess() === "guest"
  const opener = useRef<HTMLElement | null>(null)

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
  const grouped = pledged.length > 0 && inWallet.length > 0

  const renderRow = (row: CollateralPickerRow) => {
    const { pool } = row
    const isSelected = pool.id === selectedPoolId
    const isWallet = row.source === "wallet"
    const known = row.valueUsd != null
    const hf = row.healthFactor ?? Number.POSITIVE_INFINITY
    const status = getHealthStatus(hf)
    const sharedCredit = !isWallet && pool.ownCollateralUsd === 0 && pool.collateralUsd > 0
    // Two short lines, never cut.
    const label = lpPickerLabel({ name: pool.name, venue: pool.venue, feeTier: pool.category, range: rangeOf(pool.id) })
    // A pool whose hook sets its fee says so: it read as a second copy of the plain pool of its pair.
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
        {/* The names keep their width; the value takes what is left and fits it, never cut. */}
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
            title={sharedCredit ? t("Shared credit") : undefined}
          >
            {/* To the cent, as the token lists beside it state a balance ("$10.0K" next to "$999.81"). */}
            {known ? <FitFigure value={exact(row.valueUsd ?? 0)} /> : "—"}
            {sharedCredit ? <span className="sr-only"> {t("Shared credit")}</span> : null}
          </span>
          {/* A wallet LP has no health factor, and its section says where it is: "Pledge" here read as pledged. */}
          {isWallet ? null : (
            <span
              className={cn(
                "inline-flex items-center gap-1 whitespace-nowrap text-[11px] font-normal leading-4",
                known ? status.textClass : "text-muted-foreground",
              )}
            >
              {known ? <span className={cn("inline-block size-1.5 rounded-full", status.dotClass)} /> : null}
              {/* The full name and the figure as the review and receipt write it ("HF ∞"). */}
              {t("Health factor")} {!known ? "—" : formatHealthFactor(hf)}
            </span>
          )}
        </div>
        {isSelected ? <Check className="ml-1 h-3.5 w-3.5 text-foreground" /> : null}
      </button>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={PICKER_CONTENT_CLASS}
        // Opened from a plain button (no Radix trigger): Esc or a pick puts focus back on that button, never on the page.
        onOpenAutoFocus={() => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        }}
        onCloseAutoFocus={(event) => {
          if (!opener.current?.isConnected) return
          event.preventDefault()
          opener.current.focus()
        }}
      >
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
            // Nothing borrowed here to repay. Debt held inside a loop is never listed: Loop's Deleverage or Close repays it, so the empty list says so and leads there (the bare note read as broken).
            <div className="flex flex-col items-center px-4 pb-6 pt-8 text-center">
              <p className="text-[15px] font-normal leading-6 text-foreground">{t("No debt to repay here")}</p>
              <p className="mt-1 text-[13px] leading-5 text-muted-foreground">{t("Debt inside a Leverage position is repaid from Leverage.")}</p>
              <Link
                href="/leverage"
                onClick={() => onOpenChange(false)}
                className="mt-4 inline-flex h-9 items-center rounded-full bg-field-bottom px-4 text-[14px] font-normal text-foreground transition-colors hover:bg-hover"
              >
                {t("Go to Leverage")}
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
