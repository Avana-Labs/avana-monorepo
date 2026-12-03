"use client"

import { useId, useState, type ReactNode } from "react"
import { ChevronDown } from "@/app/components/icons"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { healthFactorBand } from "@/app/lib/health/health-factor-bands"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { cn } from "@/lib/utils"

/** "Health 1.74 · Watch" (one account) or "Lowest health 2.11 · Moderate" (several), tinted by its band. */
export function HealthChip({ value, lowest = false }: { value: number | null; lowest?: boolean }) {
  const { t } = useTranslation()
  if (value == null) return null
  const band = healthFactorBand(value)
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full bg-table-header px-2.5 py-1 text-[12px] whitespace-nowrap",
        band.status.textClass,
      )}
    >
      <span className={cn("size-1.5 rounded-full", band.status.dotClass)} />
      {lowest ? t("Lowest health") : t("Health")} {formatHealthFactor(value)} · {t(band.label)}
    </span>
  )
}

/** A Spoke group: its header, then either its accounts or, collapsed, one summary line. */
export function SpokeGroupCard({
  header,
  collapsedSummary,
  defaultOpen = true,
  children,
}: {
  header: ReactNode
  collapsedSummary: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(defaultOpen)
  const bodyId = useId()
  return (
    <section className="overflow-hidden rounded-radius-md border border-border bg-background">
      <div className="flex items-center gap-3 bg-table-header/60 px-4 py-3 md:px-5">
        <div className="min-w-0 flex-1">{header}</div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={open ? t("Collapse") : t("Expand")}
          onClick={() => setOpen((value) => !value)}
          className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ChevronDown className={cn("size-4 transition-transform", open ? "rotate-0" : "-rotate-90")} />
        </button>
      </div>
      <div id={bodyId} className="divide-y divide-border border-t border-border dark:divide-white/6">
        {open ? children : collapsedSummary}
      </div>
    </section>
  )
}

/** The header's text: venue, then its Hub and the number of accounts. */
export function GroupTitle({ venue, details }: { venue: string; details: string[] }) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-[14px]">
      <span className="font-medium text-foreground">{venue}</span>
      {details.filter(Boolean).map((detail) => (
        <span key={detail} className="text-muted-foreground">
          · {detail}
        </span>
      ))}
    </div>
  )
}

/**
 * A row (collateral or debt) that opens a band under it holding an existing card (Credit Health, Borrowing Power).
 * The band shares the row's surface so the card reads as part of the row.
 */
export function ExpandableRow({
  summary,
  detail,
  label,
  defaultOpen = false,
}: {
  summary: ReactNode
  detail: ReactNode
  label: string
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const detailId = useId()
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={detailId}
        aria-label={label}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-muted/40 md:px-5"
      >
        <div className="min-w-0 flex-1">{summary}</div>
        <ChevronDown
          aria-hidden
          className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>
      {open ? (
        <div
          id={detailId}
          className="border-t border-border bg-table-header/40 px-4 py-3 md:px-5 [&>div]:!rounded-none [&>div]:!border-0 [&>div]:!bg-transparent [&>div]:!px-0 [&>div]:!shadow-none"
        >
          {detail}
        </div>
      ) : null}
    </div>
  )
}

/** The figure on the right of a row, over its caption. */
export function RowFigure({ value, caption }: { value: ReactNode; caption?: ReactNode }) {
  return (
    <div className="shrink-0 text-right">
      <div className="font-data text-[15px] text-foreground">{value}</div>
      {caption != null ? <div className="mt-0.5 text-[13px] text-muted-foreground">{caption}</div> : null}
    </div>
  )
}

/** The line that closes a group or account: a note on the left, its actions on the right. */
export function GroupFooter({ note, actions }: { note?: ReactNode; actions: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3 md:px-5">
      <div className="min-w-0 flex-1 text-[13px] text-muted-foreground">{note}</div>
      <div className="flex shrink-0 items-center gap-2">{actions}</div>
    </div>
  )
}
