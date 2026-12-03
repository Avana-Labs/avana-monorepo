"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { DashboardLoading } from "@/app/components/loading-states"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { tableStickyCell } from "@/app/lib/ui/table-row-hover"
import { cn } from "@/lib/utils"
import { ListHeading, ListRow, ListSurface, TAB_STATS_GRID_CLASS, TabStatLoading } from "../list-primitives"
import {
  AccountTable,
  COMPACT_BODY_ROW,
  COMPACT_CELL_CAPTION,
  COMPACT_CELL_INDEX,
  COMPACT_CELL_NUMERIC,
  COMPACT_CELL_PADDING,
  COMPACT_CELL_PADDING_LEADING,
  COMPACT_CELL_PADDING_TRAILING,
  COMPACT_CELL_PRIMARY,
  FULL_TABLE_ONLY,
  useAccountCellClass,
  type AccountTableColumn,
} from "./account-table"
import { SpokeGroupCard } from "./group-primitives"

/**
 * A Portfolio 2 tab while the wallet's positions load: the tab's own frame (its four figures, its list headings, rows
 * and Spoke cards with their account table, from list-primitives, group-primitives and account-table) with grey bars
 * where the values go, so the tab fills in where it was drawn. After a long wait it offers Try again
 * (DashboardLoading).
 */

/** A grey bar on a line of text, centred so the line keeps its height. */
function Bar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block h-[1em] rounded-xs align-middle", className)} />
}

/** The picture of a tab is not a control: nothing in it can be focused or clicked. */
function makeInert(node: HTMLElement | null) {
  node?.setAttribute("inert", "")
}

/** List rows as the tabs draw them: a 32px token icon, a title over its line, a figure over its caption, an action. */
function RowsLoading({ count }: { count: number }) {
  return (
    <ListSurface>
      {Array.from({ length: count }, (_, index) => (
        <ListRow
          key={index}
          icon={<Skeleton className="size-8 rounded-full" />}
          title={<Bar className="w-16" />}
          subtitle={<Bar className="w-32" />}
          figure={<Bar className="w-16" />}
          caption={<Bar className="w-12" />}
          action={<Bar className="w-14" />}
        />
      ))}
    </ListSurface>
  )
}

/**
 * A Spoke card as the Borrow and Loop tabs draw it: its header (venue icon and title) over its account table, with the
 * tab's own column headings and two compact rows.
 */
function SpokeCardLoading({ columns }: { columns: readonly AccountTableColumn[] }) {
  return (
    <SpokeGroupCard
      header={
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-[22px] shrink-0 rounded-full" />
          <span className="text-[14px]">
            <Bar className="w-40" />
          </span>
        </div>
      }
      collapsedSummary={null}
    >
      <AccountTable columns={columns}>
        {[0, 1].map((index) => (
          <AccountRowLoading key={index} index={index} cellCount={columns.length} />
        ))}
      </AccountTable>
    </SpokeGroupCard>
  )
}

/**
 * An account row as AccountTableRow draws it: its number, a 32px pair over two lines, its figures, a row button, each
 * at the widths its column shows (M1).
 */
function AccountRowLoading({ index, cellCount }: { index: number; cellCount: number }) {
  const cellClass = useAccountCellClass()
  return (
    <tr className={COMPACT_BODY_ROW} data-testid="portfolio2-account-row-loading">
      <td className={cn(COMPACT_CELL_PADDING_LEADING, COMPACT_CELL_INDEX, FULL_TABLE_ONLY)}>{index + 1}</td>
      <td className={cn(COMPACT_CELL_PADDING, tableStickyCell("body"))}>
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="min-w-0">
            <div className={COMPACT_CELL_PRIMARY}>
              <Bar className="w-24" />
            </div>
            <div className={COMPACT_CELL_CAPTION}>
              <Bar className="w-32" />
            </div>
          </div>
        </div>
      </td>
      {Array.from({ length: cellCount }, (_, cell) => (
        <td key={cell} className={cn(COMPACT_CELL_PADDING, cellClass(cell))}>
          <div className={COMPACT_CELL_NUMERIC}>
            <Bar className="w-16" />
          </div>
        </td>
      ))}
      <td className={cn(COMPACT_CELL_PADDING_TRAILING, "text-right", FULL_TABLE_ONLY)}>
        <Skeleton className="ml-auto h-8 w-[88px] rounded-full" />
      </td>
    </tr>
  )
}

/** The Earn and Wallet tabs: four figures, then a list under its heading. */
export function ListTabLoading({
  stats,
  heading,
  onRetry,
}: {
  stats: readonly [string, string, string, string]
  heading: string
  onRetry: () => void
}) {
  const { t } = useTranslation()
  return (
    <DashboardLoading onRetry={onRetry}>
      <div className="space-y-8" ref={makeInert} aria-hidden data-testid="portfolio2-tab-loading">
        <div className={TAB_STATS_GRID_CLASS}>
          {stats.map((label) => (
            <TabStatLoading key={label} label={t(label)} />
          ))}
        </div>
        <section>
          <ListHeading title={t(heading)} note={<Bar className="w-24" />} />
          <RowsLoading count={3} />
        </section>
      </div>
    </DashboardLoading>
  )
}

/** The Borrow and Loop tabs: one Spoke card per group, its table under the tab's own columns. */
export function SpokeTabLoading({
  onRetry,
  columns,
}: {
  onRetry: () => void
  columns: readonly AccountTableColumn[]
}) {
  return (
    <DashboardLoading onRetry={onRetry}>
      <div className="space-y-4" ref={makeInert} aria-hidden data-testid="portfolio2-tab-loading">
        <SpokeCardLoading columns={columns} />
      </div>
    </DashboardLoading>
  )
}
