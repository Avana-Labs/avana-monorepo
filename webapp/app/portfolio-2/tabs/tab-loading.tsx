"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { DashboardLoading } from "@/app/components/dashboard-loading"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { tableStickyCell } from "@/app/lib/ui/table-row-hover"
import {
  TABLE_CAPTION_CLASS,
  TABLE_CELL_CLASS,
  TABLE_CELL_NUMERIC_CLASS,
  TABLE_CELL_PADDING_CLASS,
  TABLE_ROW_CLASS,
} from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { TAB_STATS_GRID_CLASS, TabStatLoading } from "../list-primitives"
import {
  ACTION_CELL_PADDING_CLASS,
  ASSET_CELL_PADDING_CLASS,
  AccountTable,
  FULL_TABLE_ONLY,
  useAccountCellClass,
  type AccountTableColumn,
} from "./account-table"
import { HoldingsHeading, HoldingsRow, HoldingsTable, type HoldingsColumn } from "./holdings-table"
import { LP_FULL_ROW_PX, LP_ROW_ACTIONS_PX, LpTable, type LpTableColumn } from "./lp-table"
import { useIsPhone } from "./phone-list"

function Bar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block h-[1em] rounded-xs align-middle", className)} />
}

function makeInert(node: HTMLElement | null) {
  node?.setAttribute("inert", "")
}

function SpokeGroupLoading({ columns }: { columns: readonly LpTableColumn[] }) {
  return (
    <section>
      <HoldingsHeading
        title={
          <span className="inline-flex items-center gap-2 align-bottom">
            <Skeleton className="size-[22px] shrink-0 rounded-full" />
            <Bar className="w-40" />
          </span>
        }
        count={<Bar className="w-16" />}
      />
      <LpTableLoading columns={columns} />
    </section>
  )
}

/** A holdings table's row while its figures come in: the name's two lines and a bar per figure, at the row's height. */
function HoldingsRowLoading({ cellCount, action = false }: { cellCount: number; action?: boolean }) {
  return (
    <HoldingsRow
      testId="portfolio2-account-row-loading"
      action={action ? <Skeleton className="ms-auto h-7 w-[88px] rounded-radius-control" /> : undefined}
      identity={
        <span className="flex min-w-0 items-center gap-3">
          <Skeleton className="size-8 shrink-0 rounded-full" />
          <span className="min-w-0">
            <span className="block text-[14px] leading-5">
              <Bar className="w-24" />
            </span>
            <span className="block text-[12px] leading-4">
              <Bar className="w-14" />
            </span>
          </span>
        </span>
      }
      cells={Array.from({ length: cellCount }, (_, cell) => (
        <span key={cell} className="block text-[14px] leading-5">
          <Bar className="w-16" />
        </span>
      ))}
    />
  )
}

function AccountRowLoading({ cellCount }: { cellCount: number }) {
  const cellClass = useAccountCellClass()
  return (
    <tr className={TABLE_ROW_CLASS} data-testid="portfolio2-account-row-loading">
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
      <td className={cn(ACTION_CELL_PADDING_CLASS, "text-end", FULL_TABLE_ONLY)}>
        {/* The row's split button (label, divider, icon): about 104px, from Loop's 95 to Withdraw's 122. */}
        <Skeleton className="ms-auto h-7 w-[104px] rounded-radius-control" />
      </td>
    </tr>
  )
}

function LpRowLoading({ cellCount, chevron }: { cellCount: number; chevron: boolean }) {
  return (
    <tr
      className={cn(
        "h-[62px]",
        "max-md:flex max-md:h-auto max-md:flex-wrap max-md:items-center max-md:gap-x-6 max-md:gap-y-2 max-md:border-b max-md:border-border max-md:px-1 max-md:py-3",
      )}
      data-testid="portfolio2-account-row-loading"
    >
      <td className="py-2 ps-4 pe-3 max-md:w-full max-md:p-0">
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
        <td key={cell} className="px-4 py-2 md:text-end max-md:p-0">
          <div className={TABLE_CELL_CLASS}>
            <Bar className="w-20" />
          </div>
          <div className={TABLE_CAPTION_CLASS}>
            <Bar className="w-14" />
          </div>
        </td>
      ))}
      <td className="py-2 ps-0 pe-4 text-end max-md:hidden">
        <span className="inline-flex items-center justify-end gap-1.5">
          <Skeleton className="h-7 w-[88px] rounded-radius-control" />
          {chevron ? <Skeleton className="size-7 rounded-radius-sm" /> : null}
        </span>
      </td>
    </tr>
  )
}

/** Borrow's and Leverage's full-width tables while they load, at their loaded columns. */
function LpTableLoading({ columns }: { columns: readonly LpTableColumn[] }) {
  return (
    <LpTable columns={columns} actionPx={LP_ROW_ACTIONS_PX} rowPx={LP_FULL_ROW_PX}>
      {[0, 1].map((index) => (
        <LpRowLoading key={index} cellCount={columns.length} chevron />
      ))}
    </LpTable>
  )
}

export function ListTabLoading({
  stats,
  heading,
  columns,
  holdingColumns,
  holdingActions = false,
  lpColumns,
  onRetry,
}: {
  stats: readonly string[]
  heading: string
  /** The phone's table. */
  columns?: readonly AccountTableColumn[]
  /** The table from md (holdings-table.tsx). */
  holdingColumns?: readonly HoldingsColumn[]
  /** The holdings table ends on its rows' actions, as Earn's deposits do. */
  holdingActions?: boolean
  lpColumns?: readonly LpTableColumn[]
  onRetry: () => void
}) {
  const { t } = useTranslation()
  const phone = useIsPhone()
  return (
    <DashboardLoading onRetry={onRetry}>
      <div className="space-y-8" ref={makeInert} aria-hidden data-testid="portfolio2-tab-loading">
        {stats.length > 0 ? (
          <div className={TAB_STATS_GRID_CLASS}>
            {stats.map((label) => (
              <TabStatLoading key={label} label={t(label)} />
            ))}
          </div>
        ) : null}
        <section>
          <HoldingsHeading title={t(heading)} count={<Bar className="w-16" />} />
          {lpColumns ? (
            <LpTableLoading columns={lpColumns} />
          ) : holdingColumns && !phone ? (
            <HoldingsTable
              columns={holdingColumns}
              assetLabel={t("Asset")}
              actionPx={holdingActions ? LP_ROW_ACTIONS_PX : undefined}
            >
              {[0, 1, 2].map((index) => (
                <HoldingsRowLoading key={index} cellCount={holdingColumns.length} action={holdingActions} />
              ))}
            </HoldingsTable>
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

export function SpokeTabLoading({
  onRetry,
  columns,
  stats,
}: {
  onRetry: () => void
  columns: readonly LpTableColumn[]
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
