"use client"

import Link from "next/link"
import { useId, useMemo, useState, type ReactNode } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { HoverActionGroup, ScrollableTable } from "@/app/components/market-table-primitives"
import { formatHealthFactor, healthFactorToneClass } from "@/app/lib/data/borrow-domain"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  TABLE_ACTION_BUTTON,
  TABLE_CELL_INDEX,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
  TABLE_INDEX_PHONE_HIDDEN,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  tableColumnLayout,
  tableStickyCell,
  type TableColumnKind,
} from "@/app/lib/ui/table-row-hover"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/**
 * Portfolio 2's table type (P28), over /borrow's table pieces, which keep their own: 13px text over 12px captions in
 * 48px rows under a 40px header strip, and h-8 13px row buttons. The Wallet tab's token table uses it too.
 */
export const COMPACT_HEADER_ROW = cn(TABLE_HEADER_ROW, "h-10 text-[13px] [&>th]:h-10 [&>th]:text-[13px]")
export const COMPACT_HEADER_CELL = cn(TABLE_HEADER_CELL, "text-[13px]")
export const COMPACT_BODY_ROW = "h-12"
export const COMPACT_CELL_PADDING = "px-4 py-1.5"
export const COMPACT_CELL_PADDING_LEADING = "py-1.5 pl-6 pr-3"
export const COMPACT_CELL_PADDING_TRAILING = "px-4 py-1.5 pr-5"
export const COMPACT_CELL_INDEX = cn(TABLE_CELL_INDEX, "text-[13px]")
export const COMPACT_CELL_PRIMARY = "text-[13px] font-normal leading-[18px] tracking-normal text-foreground dark:text-white"
export const COMPACT_CELL_NUMERIC = `${COMPACT_CELL_PRIMARY} tabular-nums whitespace-nowrap`
export const COMPACT_CELL_CAPTION = "mt-0.5 text-[12px] leading-4 tracking-normal text-muted-foreground dark:text-white/40"
/** A row's button: one minimum width so Borrow, Repay, Loop and Swap line up. */
export const COMPACT_ROW_BUTTON = cn(
  TABLE_ACTION_BUTTON,
  "h-8 min-w-[88px] gap-1.5 px-3 py-0 text-[13px] [&_svg]:size-3.5",
)

/** A value column of an account table: its header and its width in the shared table layout. */
export type AccountTableColumn = { id: string; label: string; kind: TableColumnKind }

/**
 * The wallet's accounts in the /borrow list table (P23): its header strip with #, Asset, the value columns and the
 * actions, built from the same table pieces as /borrow's Collateral table.
 */
export function AccountTable({ columns, children }: { columns: readonly AccountTableColumn[]; children: ReactNode }) {
  const { t } = useTranslation()
  const layout = useMemo(
    () => tableColumnLayout(["index", "identity", ...columns.map((column) => column.kind), "actions2"]),
    [columns],
  )
  return (
    <ScrollableTable layout={layout}>
      <thead>
        <tr className={COMPACT_HEADER_ROW}>
          <th className={cn(COMPACT_HEADER_CELL, "pl-6 pr-3", TABLE_INDEX_PHONE_HIDDEN)}>#</th>
          <th className={cn(COMPACT_HEADER_CELL, "px-4", tableStickyCell("header"))}>{t("Asset")}</th>
          {columns.map((column) => (
            <th key={column.id} className={cn(COMPACT_HEADER_CELL, "px-4")}>
              {column.label}
            </th>
          ))}
          <th className={cn(COMPACT_HEADER_CELL, "px-4 pr-5 text-right")}>
            <span className="sr-only">{t("Quick actions")}</span>
          </th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </ScrollableTable>
  )
}

/**
 * A figure in an account table's cell, over its caption. A tone colours the figure itself, so it holds in dark mode,
 * where the cell's text is white.
 */
export function AccountFigure({ value, caption, toneClassName }: { value: ReactNode; caption?: ReactNode; toneClassName?: string }) {
  return (
    <>
      <div className={cn(COMPACT_CELL_NUMERIC, "font-data")}>
        {toneClassName ? <span className={toneClassName}>{value}</span> : value}
      </div>
      {caption != null ? <div className={cn(COMPACT_CELL_CAPTION, "truncate")}>{caption}</div> : null}
    </>
  )
}

/** An account's health factor in its band's colour, or "No debt", over an optional caption. */
export function AccountHealthFigure({ value, caption }: { value: number | null | undefined; caption?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <AccountFigure
      value={value == null ? t("No debt") : formatHealthFactor(value)}
      toneClassName={value == null ? undefined : healthFactorToneClass(value)}
      caption={caption}
    />
  )
}

/** A row's action, as /borrow's Pledge button: the brand chip with its action icon. */
export function AccountAction({
  href,
  icon,
  label,
  primary = false,
}: {
  href: string
  /** The action's icon name ("borrow", "repay", "loop", "deleverage"). */
  icon: string
  label: string
  primary?: boolean
}) {
  return (
    <Button
      asChild
      size="table"
      variant={primary ? "table-primary" : "table-secondary"}
      className={COMPACT_ROW_BUTTON}
    >
      <Link href={href}>
        <ActionIcon label={icon} />
        {label}
      </Link>
    </Button>
  )
}

/**
 * One account: its number, pair and two-line name, its figures and its actions, in /borrow's row at the page's compact
 * scale. Choosing the row opens the account's Credit Health and Borrowing Power cards under it.
 */
export function AccountTableRow({
  index,
  icon,
  title,
  subtitle,
  cells,
  actions,
  detail,
  detailLabel,
}: {
  index: number
  icon: ReactNode
  title: ReactNode
  subtitle: ReactNode
  cells: readonly ReactNode[]
  actions: ReactNode
  detail: ReactNode
  /** The row's button names what it opens ("Show Credit Health for WETH / USDC"). */
  detailLabel: string
}) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const toggle = () => setOpen((value) => !value)
  return (
    <>
      <tr
        className={cn(COMPACT_BODY_ROW, "group cursor-pointer transition-colors")}
        onClick={toggle}
        data-testid="portfolio2-account-row"
      >
        <td className={cn(COMPACT_CELL_PADDING_LEADING, COMPACT_CELL_INDEX, TABLE_INDEX_PHONE_HIDDEN, TABLE_ROW_HOVER_BG)}>
          {index + 1}
        </td>
        <td className={cn(COMPACT_CELL_PADDING, tableStickyCell("body"))}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            aria-label={detailLabel}
            onClick={(event) => {
              event.stopPropagation()
              toggle()
            }}
            className="flex w-full min-w-0 items-center gap-3 rounded-radius-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:gap-2"
          >
            <span className="flex shrink-0 items-center">{icon}</span>
            <span className="min-w-0">
              <span className={cn("block truncate", COMPACT_CELL_PRIMARY)}>{title}</span>
              <span className={cn("block truncate", COMPACT_CELL_CAPTION)}>{subtitle}</span>
            </span>
          </button>
        </td>
        {cells.map((cell, cellIndex) => (
          <td key={cellIndex} className={cn(COMPACT_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
            {cell}
          </td>
        ))}
        <td
          className={cn(COMPACT_CELL_PADDING_TRAILING, "text-right", TABLE_ROW_HOVER_RIGHT)}
          onClick={(event) => event.stopPropagation()}
        >
          <HoverActionGroup className="gap-2">{actions}</HoverActionGroup>
        </td>
      </tr>
      {open ? (
        <tr id={detailId}>
          <td colSpan={cells.length + 3} className="border-y border-border bg-card px-4 pb-[18px] pt-4 md:pl-[76px] md:pr-[18px]">
            {detail}
          </td>
        </tr>
      ) : null}
    </>
  )
}
