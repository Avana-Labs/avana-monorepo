"use client"

import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react"
import { HoverActionGroup, PhoneFigureMenu, ScrollableTable } from "@/app/components/market-table-primitives"
import { formatHealthFactor, healthFactorToneClass } from "@/app/lib/data/borrow-domain"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { evenGapWidths, type EvenGapColumn } from "@/app/lib/ui/even-column-gaps"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { FitLine } from "@/app/lib/ui/fit-line"
import {
  TABLE_DASHBOARD_INDEX_PADDING,
  TABLE_PHONE_FIGURE_CELL,
  TABLE_PHONE_INDEX_CELL,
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
import { Button, buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { AssetCell } from "@/app/components/asset-cell"
import { RowActionContent } from "@/app/components/row-action-content"
import { RowMoreMenu, type RowMoreItem } from "@/app/components/row-more-menu"

// Portfolio 2's one table: every tab's list (Wallet's tokens and pools, Earn's deposits, Borrow's and Loop's accounts, Loop's markets) is this table, built from the /lend, /borrow and /loop tables' pieces (their header strip, # column, rows, cells, phone figure menu, and row buttons) at the tables' type scale (`@/app/lib/ui/type-scale`): 15px text over 13px captions in 66px rows under the 34px header strip, 32px icons.

/** A table shows only columns that fit whole and never scrolls inside itself: every desktop width keeps the row's button, as the pool tables do; below md the page's bottom bar takes it, the row's tap opening its action (or, for an account, all its actions). The # stays at every width. */
export type ColumnShowFrom = "phone" | "sm"

export const FULL_TABLE_ONLY = "max-md:hidden"
export const INDEX_CELL_SHOWN = TABLE_PHONE_INDEX_CELL

export function columnCellClass(index: number, phoneIndex: number): string {
  return index === phoneIndex ? TABLE_PHONE_FIGURE_CELL : "max-sm:hidden"
}

/** A value column's header: its cell's widths, and the strip's rounded closing end on the last column a width keeps. */
export function columnHeaderClass(columnCount: number, index: number, phoneIndex: number): string {
  return cn(
    columnCellClass(index, phoneIndex),
    index === phoneIndex && "max-sm:rounded-e-lg",
    index === columnCount - 1 && "sm:max-md:rounded-e-lg",
  )
}

export function defaultPhoneIndex(showFrom: readonly ColumnShowFrom[]): number {
  return Math.max(0, showFrom.indexOf("phone"))
}

const COL_HIDDEN_BELOW_SM: Readonly<Record<number, string>> = {
  2: "max-sm:[&_col:nth-child(2)]:hidden",
  3: "max-sm:[&_col:nth-child(3)]:hidden",
  4: "max-sm:[&_col:nth-child(4)]:hidden",
  5: "max-sm:[&_col:nth-child(5)]:hidden",
  6: "max-sm:[&_col:nth-child(6)]:hidden",
}
/** The Asset column (the second, after the #) on phones, where the columns kept split the width: 56%. From md every column keeps its reference proportion. */
const ASSET_COL_WIDTH = "max-sm:[&_col:nth-child(2)]:!w-[56%]"

/** It drops the table's min width, so it never scrolls inside itself or draws arrows; the hidden columns' `<col>`s go with their cells (below md the actions, on phones every value column but one); a phone's # is 28px; from sm to md ScrollableTable's phone widths already fit them. */
export function narrowTableClass(columnCount: number, phoneIndex: number) {
  return cn(
    "!min-w-0 max-md:[&_col:last-child]:hidden max-sm:[&_col]:!w-auto",
    "max-sm:[&_col:first-child]:!table-column max-sm:[&_col:first-child]:!w-7",
    ASSET_COL_WIDTH,
    Array.from({ length: columnCount }, (_, index) =>
      index === phoneIndex ? undefined : COL_HIDDEN_BELOW_SM[3 + index],
    ),
  )
}

/** Portfolio 2's main column at the page's full width (1120 - 340 rail - 48 gap): every table's columns are sized to fit it whole, from xl. */
export const ACCOUNT_TABLE_REFERENCE_PX = 732

/** One row button and its 20px end: "Withdraw", the widest (96px with its icon), fits whole down to 1024, where the table is 700px; the spare goes to the names. */
export const ACCOUNT_ACTION_PX = 122

/** The Asset column's content, padding included: the icon and the longest token names whole ("Coinbase Staked ETH", "BlazeStake Staked SOL"). */
const ASSET_CONTENT_PX = 232
/** A metric holds a token amount at full size ("52.22K frxUSD"), a rate a balance ("25,000.00", so it reads at the size of a "5.00" beside it); a longer figure ("12,345,678.90") fits itself to its column. */
export const VALUE_CONTENT_PX: Partial<Record<TableColumnKind, number>> = { compact: 80, rate: 104, metric: 130, metricWide: 146 }

/** A Portfolio table's columns at the reference width: the # (from xl), the Asset column, the value columns and the row button's column. The table never scrolls (narrowTableClass), so `minWidth` is the reference width. */
export function accountTableLayout(
  valueKinds: readonly TableColumnKind[],
  { assetTakesSpare = false }: { assetTakesSpare?: boolean } = {},
): TableColumnLayout {
  const indexPx = TABLE_COLUMN_MIN_PX.indexCompact
  const sized: EvenGapColumn[] = [
    { role: "fixed", width: indexPx },
    { role: "identity", width: ASSET_CONTENT_PX },
    // A table whose names run long (the Wallet's tokens, "Coinbase Staked ETH") keeps its figures to their content and
    // gives the Asset column the room left, so no name is cut while the row has room for it.
    ...valueKinds.map(
      (kind): EvenGapColumn => ({ role: assetTakesSpare ? "fixed" : "figure", width: VALUE_CONTENT_PX[kind] ?? TABLE_COLUMN_MIN_PX[kind] }),
    ),
    { role: "fixed", width: ACCOUNT_ACTION_PX },
  ]
  const widths = evenGapWidths(sized, ACCOUNT_TABLE_REFERENCE_PX, 0) ?? sized.map((column) => column.width)
  const totalPx = widths.reduce((sum, px) => sum + px, 0)
  const layoutColumns: { kind: TableColumnKind; px: number }[] = [
    { kind: "indexCompact", px: widths[0] },
    { kind: "identityCompactIndexed", px: widths[1] },
    ...valueKinds.map((kind, index) => ({ kind, px: widths[2 + index] })),
    { kind: "actionCompact", px: ACCOUNT_ACTION_PX },
  ]
  return {
    kinds: layoutColumns.map((column) => column.kind),
    minWidth: totalPx,
    widths: layoutColumns.map((column) => `${((column.px / totalPx) * 100).toFixed(3)}%`),
  }
}

export type AccountTableColumn = {
  id: string
  label: ReactNode
  kind: TableColumnKind
  showFrom: ColumnShowFrom
  menuLabel?: string
}

type TableShape = { showFrom: readonly ColumnShowFrom[]; phoneIndex: number }

const TableShapeContext = createContext<TableShape>({ showFrom: [], phoneIndex: 0 })

export function useAccountTableShape(): TableShape {
  return useContext(TableShapeContext)
}

export function useAccountCellClass(): (index: number) => string {
  const { phoneIndex } = useContext(TableShapeContext)
  return (index) => columnCellClass(index, phoneIndex)
}

export const ASSET_CELL_PADDING_CLASS = cn(TABLE_CELL_PADDING_CLASS, "max-sm:ps-2")

// From 1024 to 1279, where the table is 700px, a 16px end gives "Withdraw" its whole word; the header keeps the same end.
const ACTION_END_NARROW = "lg:max-xl:pe-4"
// There a figure column's sides are 12px, not 16px, so a change line ("▲ +$286.16 · 5.50%") keeps its full size; its header matches.
const FIGURE_SIDES_NARROW = "lg:max-xl:px-3"
export const ACTION_CELL_PADDING_CLASS = cn(TABLE_CELL_PADDING_TRAILING_CLASS, "ps-0", ACTION_END_NARROW)

/** Its columns fit the page's main column whole, so it never scrolls inside itself. */
export function AccountTable({
  columns,
  assetLabel,
  actionLabel,
  assetTakesSpare = false,
  children,
}: {
  columns: readonly AccountTableColumn[]
  assetLabel?: ReactNode
  actionLabel?: string
  /** The Asset column takes the row's spare width, the figures their content's (`accountTableLayout`). */
  assetTakesSpare?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const layout = useMemo(
    () => accountTableLayout(columns.map((column) => column.kind), { assetTakesSpare }),
    [columns, assetTakesSpare],
  )
  const showFromKey = columns.map((column) => column.showFrom).join()
  const showFrom = useMemo(() => (showFromKey ? showFromKey.split(",") : []) as ColumnShowFrom[], [showFromKey])
  const [pickedId, setPickedId] = useState<string | null>(null)
  const pickedIndex = columns.findIndex((column) => column.id === pickedId)
  const phoneIndex = pickedIndex >= 0 ? pickedIndex : defaultPhoneIndex(showFrom)
  const shape = useMemo(() => ({ showFrom, phoneIndex }), [showFrom, phoneIndex])
  const phoneFigures = columns.map((column) => ({
    id: column.id,
    label: column.menuLabel ?? (typeof column.label === "string" ? column.label : column.id),
  }))
  return (
    <ScrollableTable
      layout={layout}
      className={narrowTableClass(columns.length, phoneIndex)}
    >
      <thead>
        <tr className={TABLE_HEADER_ROW_CLASS}>
          <th className={cn(TABLE_HEADER_CELL_CLASS, TABLE_DASHBOARD_INDEX_PADDING, INDEX_CELL_SHOWN)}>#</th>
          <th
            className={cn(
              TABLE_HEADER_CELL_CLASS,
              "px-4 max-sm:ps-2",
              tableStickyCell("header"),
            )}
          >
            {assetLabel ?? t("Asset")}
          </th>
          {columns.map((column, index) => (
            <th
              key={column.id}
              className={cn(TABLE_HEADER_CELL_CLASS, "px-4", FIGURE_SIDES_NARROW, columnHeaderClass(columns.length, index, phoneIndex))}
            >
              {index === phoneIndex ? (
                <PhoneFigureMenu
                  options={phoneFigures}
                  value={columns[phoneIndex]!.id}
                  onChange={setPickedId}
                  desktop={<FitLine>{column.label}</FitLine>}
                />
              ) : (
                // A long word ("Gesundheitsfaktor") is drawn smaller rather than run into the next column.
                <FitLine>{column.label}</FitLine>
              )}
            </th>
          ))}
          <th className={cn(TABLE_HEADER_CELL_CLASS, "ps-0 pe-5 text-end", ACTION_END_NARROW, FULL_TABLE_ONLY)}>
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

export function AccountFigure({
  value,
  caption,
  toneClassName,
}: {
  value: ReactNode
  caption?: ReactNode
  toneClassName?: string
}) {
  return (
    <>
      <div className={cn(TABLE_CELL_NUMERIC_CLASS, "font-data")}>
        {typeof value === "string" ? (
          <FitFigure value={value} className={toneClassName} />
        ) : (
          // A live figure ("$12,345,678.90" counting up) is drawn smaller where its column is too narrow, never over its neighbour.
          <FitLine className={toneClassName}>{value}</FitLine>
        )}
      </div>
      {caption != null ? (
        // One line, never a third, and never cut: a caption too long for its column is drawn smaller, as its figure.
        <div className={cn(TABLE_CAPTION_CLASS, "whitespace-nowrap")}>
          {typeof caption === "string" ? <FitFigure value={caption} /> : <FitLine>{caption}</FitLine>}
        </div>
      ) : null}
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

export function AccountAction({
  href,
  icon = "",
  label,
  primary = false,
  menu,
  menuLabel,
}: {
  href: string
  /** The action's English name in ActionIcon ("borrow", "repay", "loop", "deleverage", "swap", "withdraw"...), never the translated label: the icon the button ends on, after the divider. */
  icon?: string
  label: string
  primary?: boolean
  menu?: readonly RowMoreItem[]
  menuLabel?: string
}) {
  const { t } = useTranslation()
  const button = (
    <Button
      asChild
      size="table"
      variant={primary ? "table-primary" : "table-secondary"}
      className={ROW_BUTTON_CLASS}
    >
      <ActionSheetLink href={href}>
        <RowActionContent label={label} action={icon} />
      </ActionSheetLink>
    </Button>
  )
  if (!menu?.length) return button
  // As the phone's bar: one "⋯ Manage" holds the row's main action first, then the rest, and leaves the row its room.
  return (
    <RowMoreMenu
      items={[{ label, icon, href }, ...menu]}
      label={menuLabel ?? label}
      text={t("Manage")}
      className={cn(buttonVariants({ variant: "table-secondary", size: "table" }), ROW_BUTTON_CLASS)}
    />
  )
}

const IDENTITY_CLASS =
  "flex w-full min-w-0 items-center rounded-radius-sm text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** One row: its icon and two-line name, its figures and, from md, its button, in /lend's and /borrow's row at the page's compact scale. */
export function AccountTableRow({
  icon,
  title,
  subtitle,
  cells,
  action,
  href,
  linkLabel,
  index = 0,
  testId = "portfolio2-account-row",
}: {
  icon: ReactNode
  title: ReactNode
  subtitle: ReactNode
  cells: readonly ReactNode[]
  action?: ReactNode
  href?: string
  linkLabel?: string
  index?: number
  testId?: string
}) {
  const linkRef = useRef<HTMLAnchorElement | null>(null)
  const { phoneIndex } = useAccountTableShape()
  // Never cut: a name or caption too long for the column ("80/20 WETH/AAVE", "Uniswap v3 Blue-Chip · Full range") wraps onto a further line, as the list tables' asset cells do, rather than ending in an ellipsis.
  const identity = <AssetCell icon={icon} name={title} caption={subtitle} className="w-full" wrap />
  return (
    <tr
      className={cn(TABLE_ROW_CLASS, "group transition-colors", href && "cursor-pointer")}
      onClick={href ? () => linkRef.current?.click() : undefined}
      data-testid={testId}
    >
      <td className={cn(TABLE_DASHBOARD_INDEX_PADDING, TABLE_CELL_INDEX_CLASS, INDEX_CELL_SHOWN, TABLE_ROW_HOVER_BG)}>
        {index + 1}
      </td>
      <td className={cn(ASSET_CELL_PADDING_CLASS, tableStickyCell("body"))}>
        {href ? (
          <ActionSheetLink
            ref={linkRef}
            href={href}
            aria-label={linkLabel}
            onClick={(event) => event.stopPropagation()}
            className={IDENTITY_CLASS}
          >
            {identity}
          </ActionSheetLink>
        ) : (
          <div className={IDENTITY_CLASS}>{identity}</div>
        )}
      </td>
      {cells.map((cell, cellIndex) => (
        <td
          key={cellIndex}
          className={cn(TABLE_CELL_PADDING_CLASS, FIGURE_SIDES_NARROW, TABLE_ROW_HOVER_BG, columnCellClass(cellIndex, phoneIndex))}
        >
          {cell}
        </td>
      ))}
      <td
        className={cn(ACTION_CELL_PADDING_CLASS, "text-end", TABLE_ROW_HOVER_RIGHT, FULL_TABLE_ONLY)}
        onClick={(event) => event.stopPropagation()}
      >
        {action ? <HoverActionGroup className="gap-2">{action}</HoverActionGroup> : null}
      </td>
    </tr>
  )
}
