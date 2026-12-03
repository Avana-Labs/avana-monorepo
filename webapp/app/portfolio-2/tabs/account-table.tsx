"use client"

import Link from "next/link"
import { useId, useMemo, useState, type ReactNode } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { HoverActionGroup, ScrollableTable } from "@/app/components/market-table-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  TABLE_ACTION_BUTTON,
  TABLE_BODY_ROW,
  TABLE_CELL_CAPTION,
  TABLE_CELL_INDEX,
  TABLE_CELL_NUMERIC,
  TABLE_CELL_PADDING,
  TABLE_CELL_PADDING_LEADING,
  TABLE_CELL_PADDING_TRAILING,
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
        <tr className={TABLE_HEADER_ROW}>
          <th className={cn(TABLE_HEADER_CELL, "pl-6 pr-3", TABLE_INDEX_PHONE_HIDDEN)}>#</th>
          <th className={cn(TABLE_HEADER_CELL, "px-4", tableStickyCell("header"))}>{t("Asset")}</th>
          {columns.map((column) => (
            <th key={column.id} className={cn(TABLE_HEADER_CELL, "px-4")}>
              {column.label}
            </th>
          ))}
          <th className={cn(TABLE_HEADER_CELL, "px-4 pr-5 text-right")}>
            <span className="sr-only">{t("Quick actions")}</span>
          </th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </ScrollableTable>
  )
}

/** A figure in an account table's cell, over its caption, in the /borrow table's type. */
export function AccountFigure({ value, caption, toneClassName }: { value: ReactNode; caption?: ReactNode; toneClassName?: string }) {
  return (
    <>
      <div className={cn(TABLE_CELL_NUMERIC, "font-data", toneClassName)}>{value}</div>
      {caption != null ? <div className={cn(TABLE_CELL_CAPTION, "truncate")}>{caption}</div> : null}
    </>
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
      className={TABLE_ACTION_BUTTON}
    >
      <Link href={href}>
        <ActionIcon label={icon} />
        {label}
      </Link>
    </Button>
  )
}

/**
 * One account: its number, pair and two-line name, its figures and its actions, in /borrow's row. Choosing the row
 * opens the account's Credit Health and Borrowing Power cards under it.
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
        className={cn(TABLE_BODY_ROW, "group cursor-pointer transition-colors")}
        onClick={toggle}
        data-testid="portfolio2-account-row"
      >
        <td className={cn(TABLE_CELL_PADDING_LEADING, TABLE_CELL_INDEX, TABLE_INDEX_PHONE_HIDDEN, TABLE_ROW_HOVER_BG)}>
          {index + 1}
        </td>
        <td className={cn(TABLE_CELL_PADDING, tableStickyCell("body"))}>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            aria-label={detailLabel}
            onClick={(event) => {
              event.stopPropagation()
              toggle()
            }}
            className="flex w-full min-w-0 items-center gap-4 rounded-radius-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:gap-2"
          >
            <span className="flex shrink-0 items-center">{icon}</span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-normal tracking-normal text-foreground dark:text-white">
                {title}
              </span>
              <span className="mt-1 block truncate text-[13px] font-normal tracking-normal text-muted-foreground dark:text-white/38">
                {subtitle}
              </span>
            </span>
          </button>
        </td>
        {cells.map((cell, cellIndex) => (
          <td key={cellIndex} className={cn(TABLE_CELL_PADDING, TABLE_ROW_HOVER_BG)}>
            {cell}
          </td>
        ))}
        <td
          className={cn(TABLE_CELL_PADDING_TRAILING, "text-right", TABLE_ROW_HOVER_RIGHT)}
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
