"use client"

import Link from "next/link"
import { createContext, useContext, useId, useMemo, useState, type ReactNode } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { HoverActionGroup, ScrollableTable } from "@/app/components/market-table-primitives"
import { formatHealthFactor, healthFactorToneClass } from "@/app/lib/data/borrow-domain"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  TABLE_ACTION_BUTTON,
  TABLE_CELL_INDEX,
  TABLE_HEADER_CELL,
  TABLE_HEADER_ROW,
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

/**
 * Where a table's value column shows (M1). "phone": at every width; it is the one figure a phone keeps, right-aligned
 * there with the row's second figure under it. "sm": from 640px. A table shows only columns that fit whole and never
 * scrolls inside itself: below xl the # and actions columns give way too (FULL_TABLE_ONLY), the row's actions moving
 * under its value or into what its tap opens.
 */
export type ColumnShowFrom = "phone" | "sm"

/** The # and actions cells: from xl only. */
export const FULL_TABLE_ONLY = "max-xl:hidden"
/** The Asset header's rounded left end below xl, where a # header before it is hidden. */
export const NARROW_ASSET_HEADER = "max-xl:rounded-l-lg"

const COLUMN_CELL_CLASS: Readonly<Record<ColumnShowFrom, string>> = {
  phone: "max-sm:text-right",
  sm: "max-sm:hidden",
}

/** A value column's header and body cells at the widths it shows. */
export function columnCellClass(from: ColumnShowFrom | undefined): string {
  return COLUMN_CELL_CLASS[from ?? "sm"]
}

/** A value column's header: its cell's widths, and the strip's rounded right end on the last column a width keeps. */
export function columnHeaderClass(showFrom: readonly ColumnShowFrom[], index: number): string {
  const lastOnPhones = showFrom.lastIndexOf("phone")
  const lastBelowXl = Math.max(lastOnPhones, showFrom.lastIndexOf("sm"))
  return cn(
    columnCellClass(showFrom[index]),
    index === lastOnPhones && "max-sm:rounded-r-lg",
    index === lastBelowXl && "sm:max-xl:rounded-r-lg",
  )
}

// Whole class names, so Tailwind sees them: the n-th `<col>` hidden below sm, with its column's cells.
const COL_HIDDEN_BELOW_SM: Readonly<Record<number, string>> = {
  2: "max-sm:[&_col:nth-child(2)]:hidden",
  3: "max-sm:[&_col:nth-child(3)]:hidden",
  4: "max-sm:[&_col:nth-child(4)]:hidden",
  5: "max-sm:[&_col:nth-child(5)]:hidden",
  6: "max-sm:[&_col:nth-child(6)]:hidden",
}
/** The Asset column's share where the columns kept split the width: 58% on phones, 38% from md to xl. */
const ASSET_COL_WIDTH: Readonly<Record<1 | 2, string>> = {
  1: "max-sm:[&_col:nth-child(1)]:!w-[58%] md:max-xl:[&_col:nth-child(1)]:!w-[38%]",
  2: "max-sm:[&_col:nth-child(2)]:!w-[58%] md:max-xl:[&_col:nth-child(2)]:!w-[38%]",
}

/**
 * The `<table>` classes that fit a table whole at every width (M1), for a table whose columns are an optional # (when
 * `indexed`), Asset, its value columns (`showFrom`, in order) and its actions. It drops the table's min width, so it
 * never scrolls inside itself or draws arrows; the hidden columns' `<col>`s go with their cells; and below xl the
 * columns kept share the width (from sm to md ScrollableTable's phone widths already fit them). From xl every column
 * shows, at the layout's widths.
 */
export function narrowTableClass(showFrom: readonly ColumnShowFrom[], { indexed = false }: { indexed?: boolean } = {}) {
  const assetCol = indexed ? 2 : 1
  return cn(
    "!min-w-0 max-xl:[&_col:last-child]:hidden max-sm:[&_col]:!w-auto md:max-xl:[&_col]:!w-auto",
    indexed && "max-xl:[&_col:first-child]:hidden",
    ASSET_COL_WIDTH[assetCol],
    showFrom.map((from, index) => (from === "sm" ? COL_HIDDEN_BELOW_SM[assetCol + 1 + index] : undefined)),
  )
}

/**
 * Portfolio 2's main column inside a group card at the page's full width (1120 - 340 rail - 48 gap - 2 border): the
 * account tables' columns are sized to fit it whole.
 */
const ACCOUNT_TABLE_REFERENCE_PX = 730

/** A value column of an account table: its header, its width in the table's layout, and where it shows. */
export type AccountTableColumn = { id: string; label: string; kind: TableColumnKind; showFrom: ColumnShowFrom }

/** Where the table's value columns show, for its rows' cells. */
const ColumnsShowFrom = createContext<readonly ColumnShowFrom[]>([])

/** The classes of a row's value cell `index` at the widths its column shows. */
export function useAccountCellClass(): (index: number) => string {
  const showFrom = useContext(ColumnsShowFrom)
  return (index) => columnCellClass(showFrom[index])
}

/**
 * The wallet's accounts in the /borrow list table (P23): its header strip with Asset, the value columns and the row's
 * button, built from the same table pieces as /borrow's Collateral table. Its columns fit the page's main column
 * whole, so it never scrolls inside itself (M1).
 */
export function AccountTable({ columns, children }: { columns: readonly AccountTableColumn[]; children: ReactNode }) {
  const { t } = useTranslation()
  const layout = useMemo(
    () =>
      tableColumnLayout(["identityCompactIndexed", ...columns.map((column) => column.kind), "actionCompact"], {
        referenceWidth: ACCOUNT_TABLE_REFERENCE_PX,
      }),
    [columns],
  )
  const showFrom = useMemo(() => columns.map((column) => column.showFrom), [columns])
  return (
    <ScrollableTable layout={layout} className={narrowTableClass(showFrom)}>
      <thead>
        <tr className={COMPACT_HEADER_ROW}>
          <th className={cn(COMPACT_HEADER_CELL, "pl-6 pr-4", tableStickyCell("header"))}>{t("Asset")}</th>
          {columns.map((column, index) => (
            <th key={column.id} className={cn(COMPACT_HEADER_CELL, "px-4", columnHeaderClass(showFrom, index))}>
              {column.label}
            </th>
          ))}
          <th className={cn(COMPACT_HEADER_CELL, "px-4 pr-5 text-right", FULL_TABLE_ONLY)}>
            <span className="sr-only">{t("Quick actions")}</span>
          </th>
        </tr>
      </thead>
      <ColumnsShowFrom.Provider value={showFrom}>
        <tbody>{children}</tbody>
      </ColumnsShowFrom.Provider>
    </ScrollableTable>
  )
}

/**
 * A figure in an account table's cell, over its caption. A tone colours the figure itself, so it holds in dark mode,
 * where the cell's text is white. `phoneSub` is the row's second figure, which a phone shows under this one in place
 * of the caption (M1).
 */
export function AccountFigure({
  value,
  caption,
  toneClassName,
  phoneSub,
}: {
  value: ReactNode
  caption?: ReactNode
  toneClassName?: string
  phoneSub?: ReactNode
}) {
  return (
    <>
      <div className={cn(COMPACT_CELL_NUMERIC, "font-data")}>
        {toneClassName ? <span className={toneClassName}>{value}</span> : value}
      </div>
      {caption != null ? (
        <div className={cn(COMPACT_CELL_CAPTION, "truncate", phoneSub != null && "max-sm:hidden")}>{caption}</div>
      ) : null}
      {phoneSub != null ? <div className={PHONE_SUB_LINE}>{phoneSub}</div> : null}
    </>
  )
}

/** The second figure under a phone's one figure: 12px, muted (M1). */
export const PHONE_SUB_LINE = "mt-0.5 truncate text-xs tabular-nums text-muted-foreground sm:hidden"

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
 * One account: its pair and two-line name, its figures and, from xl, its main button (P23's right-hand action), in
 * /borrow's row at the page's compact scale. Choosing the row opens all its actions over its Credit Health and
 * Borrowing Power cards.
 */
export function AccountTableRow({
  icon,
  title,
  subtitle,
  cells,
  action,
  actions,
  detail,
  detailLabel,
}: {
  icon: ReactNode
  title: ReactNode
  subtitle: ReactNode
  cells: readonly ReactNode[]
  /** The row's own button, from xl. */
  action: ReactNode
  /** Every action of the account, which the row's tap opens. */
  actions: ReactNode
  detail: ReactNode
  /** The row's button names what it opens ("Show Credit Health for WETH / USDC"). */
  detailLabel: string
}) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const cellClass = useAccountCellClass()
  const toggle = () => setOpen((value) => !value)
  return (
    <>
      <tr
        className={cn(COMPACT_BODY_ROW, "group cursor-pointer transition-colors")}
        onClick={toggle}
        data-testid="portfolio2-account-row"
      >
        <td className={cn(COMPACT_CELL_PADDING_LEADING, "pr-4", tableStickyCell("body"))}>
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
          <td key={cellIndex} className={cn(COMPACT_CELL_PADDING, TABLE_ROW_HOVER_BG, cellClass(cellIndex))}>
            {cell}
          </td>
        ))}
        <td
          className={cn(COMPACT_CELL_PADDING_TRAILING, "text-right", TABLE_ROW_HOVER_RIGHT, FULL_TABLE_ONLY)}
          onClick={(event) => event.stopPropagation()}
        >
          <HoverActionGroup className="gap-2">{action}</HoverActionGroup>
        </td>
      </tr>
      {open ? (
        <tr id={detailId}>
          <td colSpan={cells.length + 2} className="border-y border-border bg-card px-4 pb-[18px] pt-4 md:pl-[76px] md:pr-[18px]">
            {/* The account's actions, the row's button among them: below xl the row has no button (M1). */}
            <div className="mb-3 flex flex-wrap gap-2" data-testid="portfolio2-account-actions">
              {actions}
            </div>
            {detail}
          </td>
        </tr>
      ) : null}
    </>
  )
}
