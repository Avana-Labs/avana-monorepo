"use client"

import Link from "next/link"
import { createContext, useContext, useId, useMemo, useRef, useState, type ReactNode } from "react"
import {
  HoverActionGroup,
  PhoneFigureHeader,
  PhoneSubline,
  ScrollableTable,
} from "@/app/components/market-table-primitives"
import { formatHealthFactor, healthFactorToneClass } from "@/app/lib/data/borrow-domain"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  TABLE_DASHBOARD_INDEX_PADDING,
  TABLE_PHONE_FIGURE_CELL,
  TABLE_COLUMN_MIN_PX,
  TABLE_ROW_HOVER_BG,
  TABLE_ROW_HOVER_RIGHT,
  tableStickyCell,
  type TableColumnKind,
  type TableColumnLayout,
} from "@/app/lib/ui/table-row-hover"
import {
  ROW_BUTTON_CLASS,
  TABLE_CAPTION_CLASS,
  TABLE_CELL_INDEX_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_CELL_PADDING_CLASS,
  TABLE_CELL_PADDING_TRAILING_CLASS,
  TABLE_HEADER_CELL_CLASS,
  TABLE_HEADER_ROW_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AssetCell } from "@/app/components/asset-cell"
import { RowActionContent } from "@/app/components/row-action-content"

// Portfolio 2's one table (P32): every tab's list (Wallet's tokens and pools, Earn's deposits, Borrow's and Loop's
// accounts, Loop's markets) is this table, built from the /lend, /borrow and /loop tables' pieces (their header strip,
// # column, rows, cells, phone figure header and sub-line, and row buttons) at the tables' type scale
// (`@/app/lib/ui/type-scale`): 15px text over 13px captions in 66px rows under the 34px header strip, 32px icons.
// Every table is numbered, as /lend's, /borrow's and the detail pages' are.

/**
 * Where a table's value column shows (M1). "phone": at every width; it is the one figure a phone keeps, right-aligned
 * there with the row's second figure under it. "sm": from 640px. A table shows only columns that fit whole and never
 * scrolls inside itself: below xl the # and actions columns give way too (FULL_TABLE_ONLY), the row's tap opening its
 * action (or, for an account, all its actions).
 */
export type ColumnShowFrom = "phone" | "sm"

/** The # and actions cells: from xl only. */
export const FULL_TABLE_ONLY = "max-xl:hidden"
/** The Asset header's rounded left end below xl, where a # header before it is hidden. */
export const NARROW_ASSET_HEADER = "max-xl:rounded-l-lg"

const COLUMN_CELL_CLASS: Readonly<Record<ColumnShowFrom, string>> = {
  // The phone figure's cell, as on /lend and /borrow: right-aligned on phones, flush to the Asset column's padding.
  phone: TABLE_PHONE_FIGURE_CELL,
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
/**
 * The Asset column (the second, after the #) where the columns kept split the width: 58% on phones; from md to xl 27% of
 * the kept columns' percentages, which the browser scales up once the # and the row button hide (about 37% of the row),
 * so the value columns keep their xl proportions and their sub-lines ("$18,297 available") stay whole (SW5).
 */
const ASSET_COL_WIDTH = "max-sm:[&_col:nth-child(2)]:!w-[58%] md:max-xl:[&_col:nth-child(2)]:!w-[27%]"

/**
 * The `<table>` classes that fit a table whole at every width (M1), for its columns: the #, Asset, its value columns
 * (`showFrom`, in order) and its actions. It drops the table's min width, so it never scrolls inside itself or draws
 * arrows; the hidden columns' `<col>`s go with their cells (below xl the # and the actions); and below xl the columns
 * kept share the width (from sm to md ScrollableTable's phone widths already fit them). From xl every column shows, at
 * the layout's widths.
 */
export function narrowTableClass(showFrom: readonly ColumnShowFrom[]) {
  return cn(
    "!min-w-0 max-xl:[&_col:first-child]:hidden max-xl:[&_col:last-child]:hidden max-sm:[&_col]:!w-auto",
    ASSET_COL_WIDTH,
    showFrom.map((from, index) => (from === "sm" ? COL_HIDDEN_BELOW_SM[3 + index] : undefined)),
  )
}

/**
 * Portfolio 2's main column at the page's full width (1120 - 340 rail - 48 gap): every table's columns are sized to fit
 * it whole, from xl.
 */
export const ACCOUNT_TABLE_REFERENCE_PX = 732

/**
 * The row button's column: /lend's room for its button, 124px, which holds the widest split button whole ("Withdraw",
 * about 122px: its label, the divider and icon, its padding and border), and the cell's 20px right padding. The cell
 * has no left padding: the value cell before it keeps its own 16px.
 */
export const ACCOUNT_ACTION_PX = TABLE_COLUMN_MIN_PX.actionCompact

/**
 * A Portfolio table's columns at the reference width (M1): the # (from xl), the Asset column at the numbered
 * identity's 204px (a pair's name, "WBTC / cbBTC", whole on one line beside its pair icon), the value columns and the
 * row button's column. The value columns share the rest in proportion to their kinds' widths: a row's figure is one
 * line at 15px, inside its share. The table never scrolls (narrowTableClass), so `minWidth` is the reference width.
 */
export function accountTableLayout(valueKinds: readonly TableColumnKind[]): TableColumnLayout {
  const indexPx = TABLE_COLUMN_MIN_PX.indexCompact
  const assetPx = TABLE_COLUMN_MIN_PX.identityCompactIndexed
  const valueMinPx = valueKinds.reduce((sum, kind) => sum + TABLE_COLUMN_MIN_PX[kind], 0)
  const valuePx =
    valueKinds.length > 0 ? Math.max(0, ACCOUNT_TABLE_REFERENCE_PX - indexPx - assetPx - ACCOUNT_ACTION_PX) : 0
  const totalPx = indexPx + assetPx + valuePx + ACCOUNT_ACTION_PX
  const layoutColumns: { kind: TableColumnKind; px: number }[] = [
    { kind: "indexCompact", px: indexPx },
    { kind: "identityCompactIndexed", px: assetPx },
    ...valueKinds.map((kind) => ({
      kind,
      px: valueMinPx > 0 ? (valuePx * TABLE_COLUMN_MIN_PX[kind]) / valueMinPx : 0,
    })),
    { kind: "actionCompact", px: ACCOUNT_ACTION_PX },
  ]
  return {
    kinds: layoutColumns.map((column) => column.kind),
    minWidth: totalPx,
    widths: layoutColumns.map((column) => `${((column.px / totalPx) * 100).toFixed(3)}%`),
  }
}

/**
 * A value column of a Portfolio table: its header, its width in the table's layout, and where it shows. The phone
 * figure's column names its sub-line in `phoneLabel`: on phones its header reads "Label · Phone label", as /lend's
 * "APY · Total Deposits" does (M1).
 */
export type AccountTableColumn = {
  id: string
  label: ReactNode
  kind: TableColumnKind
  showFrom: ColumnShowFrom
  phoneLabel?: ReactNode
}

/** The table's shape, for its rows' cells: where its value columns show. */
type TableShape = { showFrom: readonly ColumnShowFrom[] }

const TableShapeContext = createContext<TableShape>({ showFrom: [] })

/** The shape of the table a row sits in. */
export function useAccountTableShape(): TableShape {
  return useContext(TableShapeContext)
}

/** The classes of a row's value cell `index` at the widths its column shows. */
export function useAccountCellClass(): (index: number) => string {
  const { showFrom } = useContext(TableShapeContext)
  return (index) => columnCellClass(showFrom[index])
}

/** The Asset cell's padding: after the # cell from xl; below xl, where the # is hidden, the row's leading inset. */
export const ASSET_CELL_PADDING_CLASS = cn(TABLE_CELL_PADDING_CLASS, "max-xl:pl-6")

/** The row button's cell: the trailing padding on its right and none on its left (ACCOUNT_ACTION_PX). */
export const ACTION_CELL_PADDING_CLASS = cn(TABLE_CELL_PADDING_TRAILING_CLASS, "pl-0")

/**
 * A Portfolio table (P32): its header strip with the # (from xl), Asset, the value columns and the row's button, built
 * from the same table pieces as /lend's and /borrow's tables. Its columns fit the page's main column whole, so it
 * never scrolls inside itself (M1).
 */
export function AccountTable({
  columns,
  assetLabel,
  actionLabel,
  children,
}: {
  columns: readonly AccountTableColumn[]
  /** The first column's header: "Asset" unless given ("Pool", "Market"). */
  assetLabel?: ReactNode
  /** The row buttons' column, named for screen readers: "Quick actions" unless given. */
  actionLabel?: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  const layout = useMemo(() => accountTableLayout(columns.map((column) => column.kind)), [columns])
  const showFrom = useMemo(() => columns.map((column) => column.showFrom), [columns])
  const shape = useMemo(() => ({ showFrom }), [showFrom])
  return (
    <ScrollableTable layout={layout} className={narrowTableClass(showFrom)}>
      <thead>
        <tr className={TABLE_HEADER_ROW_CLASS}>
          <th className={cn(TABLE_HEADER_CELL_CLASS, TABLE_DASHBOARD_INDEX_PADDING, FULL_TABLE_ONLY)}>#</th>
          <th
            className={cn(TABLE_HEADER_CELL_CLASS, "px-4 max-xl:pl-6", NARROW_ASSET_HEADER, tableStickyCell("header"))}
          >
            {assetLabel ?? t("Asset")}
          </th>
          {columns.map((column, index) => (
            <th key={column.id} className={cn(TABLE_HEADER_CELL_CLASS, "px-4", columnHeaderClass(showFrom, index))}>
              {column.phoneLabel != null ? (
                <PhoneFigureHeader
                  primary={column.label}
                  secondary={<span className="min-w-0 truncate">{column.phoneLabel}</span>}
                />
              ) : (
                column.label
              )}
            </th>
          ))}
          <th className={cn(TABLE_HEADER_CELL_CLASS, "pl-0 pr-5 text-right", FULL_TABLE_ONLY)}>
            <span className="sr-only">{actionLabel ?? t("Quick actions")}</span>
          </th>
        </tr>
      </thead>
      <TableShapeContext.Provider value={shape}>
        <tbody>{children}</tbody>
      </TableShapeContext.Provider>
    </ScrollableTable>
  )
}

/**
 * A figure in a table's cell, over its caption. A tone colours the figure itself, so it holds in dark mode, where the
 * cell's text is white. `phoneSub` is the row's second figure, which a phone shows under this one in place of the
 * caption (M1's `PhoneSubline`).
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
      <div className={cn(TABLE_CELL_NUMERIC_CLASS, "font-data")}>
        {toneClassName ? <span className={toneClassName}>{value}</span> : value}
      </div>
      {caption != null ? (
        <div
          // Never cut (SW6): a caption longer than its column ("USDC · 5.21% APR") wraps onto a further line.
          className={cn(TABLE_CAPTION_CLASS, "break-words", phoneSub != null && "max-sm:hidden")}
        >
          {caption}
        </div>
      ) : null}
      {phoneSub != null ? <PhoneSubline className="truncate">{phoneSub}</PhoneSubline> : null}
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

/**
 * A row's action, as /lend's Deposit and /borrow's Pledge buttons: the table chip, split into its label, a thin
 * divider and its action icon (RowActionContent).
 */
export function AccountAction({
  href,
  icon = "",
  label,
  primary = false,
}: {
  href: string
  /**
   * The action's English name in ActionIcon ("borrow", "repay", "loop", "deleverage", "swap", "withdraw"...), never
   * the translated label: the icon the button ends on, after the divider. One with no icon keeps the label alone.
   */
  icon?: string
  label: string
  primary?: boolean
}) {
  return (
    <Button
      asChild
      size="table"
      variant={primary ? "table-primary" : "table-secondary"}
      className={ROW_BUTTON_CLASS}
    >
      <Link href={href}>
        <RowActionContent label={label} action={icon} />
      </Link>
    </Button>
  )
}

const IDENTITY_CLASS =
  "flex w-full min-w-0 items-center rounded-radius-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * One row: its icon and two-line name, its figures and, from xl, its button, in /lend's and /borrow's row at the
 * page's compact scale. An account (`detail`) opens all its actions over its Credit Health and Borrowing Power cards
 * when chosen; any other row (`href`) opens its action, as its button does, so a width without the button still
 * reaches it.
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
  href,
  linkLabel,
  index = 0,
  testId = "portfolio2-account-row",
}: {
  icon: ReactNode
  title: ReactNode
  subtitle: ReactNode
  cells: readonly ReactNode[]
  /** The row's own button, from xl. */
  action?: ReactNode
  /** Every action of the account, which the row's tap opens. */
  actions?: ReactNode
  detail?: ReactNode
  /** The row's button names what it opens ("Show Credit Health for WETH / USDC"). */
  detailLabel?: string
  /** Where the row's tap goes when it has no detail: its action's page. */
  href?: string
  /** The row's link names where it goes ("Swap USDC"). */
  linkLabel?: string
  /** The row's place in its table, for its # cell. */
  index?: number
  testId?: string
}) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const linkRef = useRef<HTMLAnchorElement | null>(null)
  const { showFrom } = useAccountTableShape()
  const expandable = detail != null
  const toggle = () => setOpen((value) => !value)
  // DS1's asset cell: the 32px icon or pair, the name over its caption. Never cut (SW6): a name or caption too long for
  // the column ("80/20 WETH/AAVE", "Uniswap v3 Blue-Chip · Full range") wraps onto a further line, as the list tables'
  // asset cells do, rather than ending in an ellipsis.
  const identity = <AssetCell icon={icon} name={title} caption={subtitle} className="w-full" wrap />
  return (
    <>
      <tr
        className={cn(TABLE_ROW_CLASS, "group transition-colors", (expandable || href) && "cursor-pointer")}
        onClick={expandable ? toggle : href ? () => linkRef.current?.click() : undefined}
        data-testid={testId}
      >
        <td className={cn(TABLE_DASHBOARD_INDEX_PADDING, TABLE_CELL_INDEX_CLASS, FULL_TABLE_ONLY, TABLE_ROW_HOVER_BG)}>
          {index + 1}
        </td>
        <td className={cn(ASSET_CELL_PADDING_CLASS, tableStickyCell("body"))}>
          {expandable ? (
            <button
              type="button"
              aria-expanded={open}
              aria-controls={detailId}
              aria-label={detailLabel}
              onClick={(event) => {
                event.stopPropagation()
                toggle()
              }}
              className={IDENTITY_CLASS}
            >
              {identity}
            </button>
          ) : href ? (
            <Link
              ref={linkRef}
              href={href}
              aria-label={linkLabel}
              onClick={(event) => event.stopPropagation()}
              className={IDENTITY_CLASS}
            >
              {identity}
            </Link>
          ) : (
            <div className={IDENTITY_CLASS}>{identity}</div>
          )}
        </td>
        {cells.map((cell, cellIndex) => (
          <td
            key={cellIndex}
            className={cn(TABLE_CELL_PADDING_CLASS, TABLE_ROW_HOVER_BG, columnCellClass(showFrom[cellIndex]))}
          >
            {cell}
          </td>
        ))}
        <td
          className={cn(ACTION_CELL_PADDING_CLASS, "text-right", TABLE_ROW_HOVER_RIGHT, FULL_TABLE_ONLY)}
          onClick={(event) => event.stopPropagation()}
        >
          {action ? <HoverActionGroup className="gap-2">{action}</HoverActionGroup> : null}
        </td>
      </tr>
      {expandable && open ? (
        <tr id={detailId}>
          <td
            colSpan={cells.length + 3}
            className="border-y border-border bg-card px-4 pb-[18px] pt-4 md:pl-[76px] md:pr-[18px]"
          >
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
