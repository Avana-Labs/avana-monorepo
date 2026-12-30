"use client"

import { Skeleton } from "@/components/ui/skeleton"
import { DashboardLoading } from "@/app/components/dashboard-loading"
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
import { LP_ACTION_PX, LpTable, useLpIndexCellClass, type LpTableColumn } from "./lp-table"

function Bar({ className }: { className?: string }) {
  return <Skeleton className={cn("inline-block h-[1em] rounded-xs align-middle", className)} />
}

function makeInert(node: HTMLElement | null) {
  node?.setAttribute("inert", "")
}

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
    >
      <LpTableLoading columns={columns} actionPx={LP_ACTION_PX.borrowAndChevron} />
    </SpokeGroupSection>
  )
}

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
      <td className={cn(ACTION_CELL_PADDING_CLASS, "text-end", FULL_TABLE_ONLY)}>
        {/* The row's split button (label, divider, icon): about 104px, from Loop's 95 to Withdraw's 122. */}
        <Skeleton className="ms-auto h-7 w-[104px] rounded-radius-control" />
      </td>
    </tr>
  )
}

function LpRowLoading({ cellCount, chevron }: { cellCount: number; chevron: boolean }) {
  const indexCellClass = useLpIndexCellClass()
  return (
    <tr
      className={cn(
        TABLE_ROW_CLASS,
        "max-md:flex max-md:h-auto max-md:flex-wrap max-md:items-center max-md:gap-x-6 max-md:gap-y-2 max-md:border-b max-md:border-border max-md:px-1 max-md:py-3",
      )}
      data-testid="portfolio2-account-row-loading"
    >
      {indexCellClass != null ? (
        <td className={indexCellClass}>
          <Bar className="w-3" />
        </td>
      ) : null}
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
        <td key={cell} className="px-3 py-2 max-md:p-0">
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

function LpTableLoading({ columns, actionPx }: { columns: readonly LpTableColumn[]; actionPx: number }) {
  return (
    <LpTable columns={columns} actionPx={actionPx}>
      {[0, 1].map((index) => (
        <LpRowLoading key={index} cellCount={columns.length} chevron={actionPx !== LP_ACTION_PX.chip} />
      ))}
    </LpTable>
  )
}

export function ListTabLoading({
  stats,
  heading,
  columns,
  lpColumns,
  onRetry,
}: {
  stats: readonly string[]
  heading: string
  columns?: readonly AccountTableColumn[]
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
