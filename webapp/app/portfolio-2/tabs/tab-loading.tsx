"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { DashboardLoading } from "@/app/components/loading-states"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { TABLE_DASHBOARD_INDEX_PADDING, tableStickyCell } from "@/app/lib/ui/table-row-hover"
import {
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_INDEX_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_CELL_PADDING_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { ListHeading, TAB_STATS_GRID_CLASS, TabStatLoading } from "../list-primitives"
import {
  ACTION_CELL_PADDING_CLASS,
  ASSET_CELL_PADDING_CLASS,
  AccountTable,
  FULL_TABLE_ONLY,
  INDEX_CELL_SHOWN,
  useAccountCellClass,
  type AccountTableColumn,
} from "./account-table"
import { SpokeGroupSection } from "./group-primitives"
import { LP_ACTION_PX, LpTable, type LpTableColumn } from "./lp-table"

/**
 * A Portfolio 2 tab while the wallet's positions load: the tab's own frame (its four figures, its list headings and
 * Spoke groups over the tab's own table, from list-primitives, group-primitives and account-table) with grey bars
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

/**
 * A Spoke group as the Borrow tab draws it: its title (venue icon and name) over its account table, with the tab's own
 * column headings and two rows.
 */
function SpokeGroupLoading({ columns }: { columns: readonly LpTableColumn[] }) {
  return (
    <SpokeGroupSection
      header={
        <div className="flex min-w-0 items-center gap-2">
          <Skeleton className="size-[22px] shrink-0 rounded-full" />
          <span className="text-[16px]">
            <Bar className="w-40" />
          </span>
        </div>
      }
      collapsedSummary={null}
    >
      <LpTableLoading columns={columns} actionPx={LP_ACTION_PX.chipAndChevron} />
    </SpokeGroupSection>
  )
}

/**
 * A row as AccountTableRow draws it: from xl its #, a 32px icon over two lines, its figures and, from xl, its button,
 * each at the widths its column shows (M1).
 */
function AccountRowLoading({ cellCount }: { cellCount: number }) {
  const cellClass = useAccountCellClass()
  return (
    <tr className={TABLE_ROW_CLASS} data-testid="portfolio2-account-row-loading">
      <td className={cn(TABLE_DASHBOARD_INDEX_PADDING, TABLE_CELL_INDEX_CLASS, INDEX_CELL_SHOWN)}>
        <Bar className="w-3" />
      </td>
      <td className={cn(ASSET_CELL_PADDING_CLASS, tableStickyCell("body"))}>
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="min-w-0">
            <div className={TABLE_CELL_CLASS}>
              <Bar className="w-24" />
            </div>
            <div className={TABLE_CAPTION_CLASS}>
              <Bar className="w-32" />
            </div>
          </div>
        </div>
      </td>
      {Array.from({ length: cellCount }, (_, cell) => (
        <td key={cell} className={cn(TABLE_CELL_PADDING_CLASS, cellClass(cell))}>
          <div className={TABLE_CELL_NUMERIC_CLASS}>
            <Bar className="w-16" />
          </div>
        </td>
      ))}
      <td className={cn(ACTION_CELL_PADDING_CLASS, "text-right", FULL_TABLE_ONLY)}>
        {/* The row's split button (label, divider, icon): about 104px, from Loop's 95 to Withdraw's 122. */}
        <Skeleton className="ml-auto h-7 w-[104px] rounded-radius-control" />
      </td>
    </tr>
  )
}

/** The LP tables' row picture (LpTableRow): the pair and its detail line, two-line figures, the button and chevron. */
function LpRowLoading({ cellCount, chevron }: { cellCount: number; chevron: boolean }) {
  return (
    <tr
      className={cn(
        TABLE_ROW_CLASS,
        "max-md:flex max-md:h-auto max-md:flex-wrap max-md:items-center max-md:gap-x-6 max-md:gap-y-2 max-md:border-b max-md:border-border max-md:px-1 max-md:py-3",
      )}
      data-testid="portfolio2-account-row-loading"
    >
      <td className="py-2 pl-4 pr-3 max-md:w-full max-md:p-0">
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <div className="min-w-0">
            <div className={TABLE_CELL_CLASS}>
              <Bar className="w-24" />
            </div>
            <div className={TABLE_CAPTION_CLASS}>
              <Bar className="w-20" />
            </div>
          </div>
        </div>
      </td>
      {Array.from({ length: cellCount }, (_, cell) => (
        <td key={cell} className="px-3 py-2 max-md:p-0">
          <div className={TABLE_CELL_CLASS}>
            <Bar className="w-20" />
          </div>
          <div className={TABLE_CAPTION_CLASS}>
            <Bar className="w-14" />
          </div>
        </td>
      ))}
      <td className="py-2 pl-0 pr-4 text-right max-md:hidden">
        <span className="inline-flex items-center justify-end gap-1.5">
          <Skeleton className="h-7 w-[88px] rounded-radius-control" />
          {chevron ? <Skeleton className="size-7 rounded-radius-sm" /> : null}
        </span>
      </td>
    </tr>
  )
}

/** An LP table (Borrow's accounts, Loop's loops) while it loads: its own header strip over two grey rows. */
function LpTableLoading({ columns, actionPx }: { columns: readonly LpTableColumn[]; actionPx: number }) {
  return (
    <LpTable columns={columns} actionPx={actionPx}>
      {[0, 1].map((index) => (
        <LpRowLoading key={index} cellCount={columns.length} chevron={actionPx === LP_ACTION_PX.chipAndChevron} />
      ))}
    </LpTable>
  )
}

/** The Earn, Wallet and Loop tabs: their figures (the ones the loaded tab shows), then their first table. */
export function ListTabLoading({
  stats,
  heading,
  columns,
  lpColumns,
  onRetry,
}: {
  stats: readonly string[]
  heading: string
  /** The first table's value columns, as the tab draws them. */
  columns?: readonly AccountTableColumn[]
  /** Instead of `columns`: the first table is an LP table (Loop's loops), drawn with these columns. */
  lpColumns?: readonly LpTableColumn[]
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
          {lpColumns ? (
            <LpTableLoading columns={lpColumns} actionPx={LP_ACTION_PX.chipAndChevron} />
          ) : (
            <AccountTable columns={columns ?? []}>
              {[0, 1, 2].map((index) => (
                <AccountRowLoading key={index} cellCount={columns?.length ?? 0} />
              ))}
            </AccountTable>
          )}
        </section>
      </div>
    </DashboardLoading>
  )
}

/** The Borrow tab: its four figures, then one Spoke group, its LP table under the tab's own columns. */
export function SpokeTabLoading({
  onRetry,
  columns,
  stats,
}: {
  onRetry: () => void
  columns: readonly LpTableColumn[]
  /** The tab's four figures, as it opens on them. */
  stats?: readonly [string, string, string, string]
}) {
  const { t } = useTranslation()
  return (
    <DashboardLoading onRetry={onRetry}>
      <div className="space-y-8" ref={makeInert} aria-hidden data-testid="portfolio2-tab-loading">
        {stats ? (
          <div className={TAB_STATS_GRID_CLASS}>
            {stats.map((label) => (
              <TabStatLoading key={label} label={t(label)} />
            ))}
          </div>
        ) : null}
        <SpokeGroupLoading columns={columns} />
      </div>
    </DashboardLoading>
  )
}
