"use client"

import { shortAddress } from "@/app/lib/short-address"
import { fixedDigits, formatMultiple } from "@/app/lib/format"
import Link from "next/link"
import { useMemo, useState } from "react"
import { TablePager, useTablePagination } from "@/app/components/table-pager"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatDetailTokenAmount } from "@/app/lib/detail-page/transaction-display"
import { formatRelativeTime } from "@/app/lib/detail-page/transaction-history"
import type { LanguageCode } from "@/app/components/display-preferences"
import {
  PhoneFigureColumnCell,
  PhoneFigureColumnHeader,
  SortHeaderButton,
} from "@/app/components/market-table-primitives"
import { TokenIcon } from "@/app/components/token-icon"
import { PHONE_INDEX_COL, PHONE_INDEX_HEADER, TABLE_HEADER_ROW, tableAriaSort } from "@/app/lib/ui/table-row-hover"
import {
  DETAIL_ADDRESS_CLASS,
  DETAIL_CELL_CLASS,
  DETAIL_FIGURE_CLASS,
  DETAIL_FIGURE_MUTED_CLASS,
  DETAIL_HOVER_CLASS,
  DETAIL_HOVER_LAST_CLASS,
  DETAIL_ICON_CLASS,
  DETAIL_ICON_ROW_CLASS,
  DETAIL_INDEX_CELL_CLASS,
  DETAIL_MUTED_CLASS,
  DETAIL_PIN_BODY,
  DETAIL_PIN_HEADER,
  DETAIL_ROW_CLASS,
  DETAIL_SLIDE_BOX,
  DETAIL_TABLE_CLASS,
} from "@/app/lib/ui/detail-table"
import { cn } from "@/lib/utils"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

export type TopHolder = {
  address: string
  /** Token amount (deposited, borrowed, collateral units); null for USD-only positions. */
  amount: number | null
  valueUsd: number
  lastActivityAt: number | null
  leverage?: number
  /** Umbrella's own supply of the asset (umbrella-hub-supply.ts): named, never an address. */
  umbrella?: true
}

export type TopHoldersVariant = "depositors" | "borrowers" | "collateral" | "loopers"

const COPY: Record<TopHoldersVariant, { title: string; share: string; amount: string; pager: string }> = {
  depositors: {
    title: "Top Depositors",
    pager: "Top Depositors pagination",
    share: "Share of deposits",
    amount: "Deposited",
  },
  borrowers: {
    title: "Top Borrowers",
    pager: "Top Borrowers pagination",
    share: "Share of borrows",
    amount: "Borrowed",
  },
  collateral: {
    title: "Top Addresses",
    pager: "Top Addresses pagination",
    share: "Share of collateral",
    amount: "Collateral value",
  },
  loopers: {
    title: "Top Leverage Users",
    pager: "Top Leverage Users pagination",
    share: "Share of deposits",
    amount: "Position size",
  },
}

/** From 1024 to 1279 Latest activity hides; below lg every column shows and the table slides inside its box. */
export const TOP_HOLDERS_COLUMNS = {
  holder: { col: "w-[18%] lg:max-xl:w-[22%]", hide: "" },
  share: { col: "w-[27%] lg:max-xl:w-[34%]", hide: "" },
  amount: { col: "w-[27%] lg:max-xl:w-[36%]", hide: "" },
  activity: { col: "w-[20%]", hide: "lg:max-xl:hidden" },
} as const

export const TOP_HOLDERS_TOKEN_COLUMNS = {
  holder: { col: "w-[16%] lg:max-xl:w-[22%]", hide: "" },
  share: { col: "w-[25%] lg:max-xl:w-[26%]", hide: "" },
  amount: { col: "w-[22%] lg:max-xl:w-[29%]", hide: "" },
  value: { col: "w-[13%] lg:max-xl:w-[15%]", hide: "" },
  activity: { col: "w-[16%]", hide: TOP_HOLDERS_COLUMNS.activity.hide },
} as const

/** The phone figure column is gone (phones show every column and slide), so its `<col>` never takes room. */
const PHONE_FIGURE_COL = "hidden"

type HolderPhoneFigure = "share" | "amount" | "value" | "activity"

function ago(seconds: number, nowMs: number, language: LanguageCode): string {
  return formatRelativeTime(new Date(seconds * 1000).toISOString(), language, nowMs)
}

/** A holder's share at 2 decimals; a positive share under 0.01% reads "<0.01%", not "0.00%". */
function shareLabel(share: number): string {
  return share > 0 && share < 0.005 ? "<0.01%" : `${fixedDigits(share, 2)}%`
}

/** The same precision as the Activity table's amounts ("163.10 DAI", "54.13 DAI"). */
function amountLabel(amount: number, valueUsd: number): string {
  // The holder's own value gives the token's price, so every row of the token shows the same decimals.
  return formatDetailTokenAmount(amount, amount > 0 ? valueUsd / amount : undefined)
}

export function TopHoldersSection({
  variant,
  holders,
  symbol,
  totalUsd,
  nowMs = Date.now(),
}: {
  variant: TopHoldersVariant
  holders: readonly TopHolder[]
  symbol?: string
  totalUsd?: number
  nowMs?: number
}) {
  const { t, language } = useTranslation()
  const { compact: compactUsd, exact } = useCurrency()
  // A holding worth less than a cent is never worth "$0.00" beside "<0.01 GHO".
  const compact = (usd: number) => (usd > 0 && usd < 0.005 ? `<${exact(0.01)}` : compactUsd(usd))
  const copy = COPY[variant]
  const [ascending, setAscending] = useState(false)
  const [phoneFigure, setPhoneFigure] = useState<HolderPhoneFigure>("share")
  const total = useMemo(
    () => totalUsd ?? holders.reduce((sum, holder) => sum + Math.max(0, holder.valueUsd), 0),
    [holders, totalUsd],
  )
  const sorted = useMemo(
    () => [...holders].sort((a, b) => (ascending ? a.valueUsd - b.valueUsd : b.valueUsd - a.valueUsd)),
    [ascending, holders],
  )
  const { page, pageCount, pageItems: rows, pageStart, setPage } = useTablePagination(sorted)
  const tokenSymbol = symbol || null
  const columns = tokenSymbol ? TOP_HOLDERS_TOKEN_COLUMNS : TOP_HOLDERS_COLUMNS
  const valueColumn = tokenSymbol ? TOP_HOLDERS_TOKEN_COLUMNS.value : null
  const phoneFigures: { id: HolderPhoneFigure; label: string }[] = [
    { id: "share", label: t(copy.share) },
    ...(tokenSymbol ? [{ id: "amount" as const, label: t(copy.amount) }] : []),
    { id: "value", label: t("Value") },
    { id: "activity", label: t("Latest activity") },
  ]

  return (
    <section aria-label={t(copy.title)} className="space-y-6" data-testid={`top-holders-${variant}`}>
      <h2 className={SECTION_TITLE_CLASS}>
        {t(copy.title)}
      </h2>

      {holders.length === 0 ? (
        <div className="rounded-radius-md border border-dashed border-border px-6 py-10 text-center text-[14px] text-muted-foreground">
          {t("No positions in this market yet.")}
        </div>
      ) : (
        <div>
          {/* The Activity History's look (lib/ui/detail-table.ts): 13px text in one-line rows, 14px figures. */}
          <div className={DETAIL_SLIDE_BOX}>
          <table className={cn(DETAIL_TABLE_CLASS, "max-lg:min-w-[680px]")}>
            <colgroup>
              <col className={PHONE_INDEX_COL} />
              <col className={columns.holder.col} />
              <col className={PHONE_FIGURE_COL} />
              <col className={cn(columns.share.col, columns.share.hide)} />
              <col className={cn(columns.amount.col, columns.amount.hide)} />
              {valueColumn ? <col className={cn(valueColumn.col, valueColumn.hide)} /> : null}
              <col className={cn(columns.activity.col, columns.activity.hide)} />
            </colgroup>
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                <th className={PHONE_INDEX_HEADER}>#</th>
                <th className={cn("px-2", DETAIL_PIN_HEADER)}>{t("Holder")}</th>
                <PhoneFigureColumnHeader options={phoneFigures} value={phoneFigure} onChange={setPhoneFigure} />
                <th
                  className={cn("px-2", columns.share.hide)}
                  aria-sort={tableAriaSort(true, ascending ? "asc" : "desc")}
                >
                  <SortHeaderButton
                    label={t(copy.share)}
                    active
                    direction={ascending ? "asc" : "desc"}
                    onClick={() => setAscending((value) => !value)}
                    truncate
                  />
                </th>
                {/* From 1024 to 1279 the strip ends at the last column shown, Latest activity being hidden there. */}
                <th className={cn("px-2", columns.amount.hide, !valueColumn && "lg:max-xl:rounded-e-lg")}>
                  {t(copy.amount)}
                </th>
                {valueColumn ? (
                  <th className={cn("px-2", valueColumn.hide, "lg:max-xl:rounded-e-lg")}>{t("Value")}</th>
                ) : null}
                <th className={cn("pl-2 pr-4", columns.activity.hide)}>{t("Latest activity")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((holder, index) => {
                const share = total > 0 ? (holder.valueUsd / total) * 100 : 0
                const tokenAmount = holder.amount != null && tokenSymbol ? holder.amount : null
                const activity = holder.lastActivityAt != null ? ago(holder.lastActivityAt, nowMs, language) : "—"
                const usdPosition = (
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={cn(DETAIL_FIGURE_CLASS, "min-w-0")}>
                      <FitFigure value={compact(holder.valueUsd)} />
                    </span>
                    {holder.leverage != null ? (
                      <span className="shrink-0 rounded-full bg-muted px-2 font-data text-[12px] leading-5 tabular-nums text-muted-foreground">
                        {formatMultiple(holder.leverage)}
                      </span>
                    ) : null}
                  </div>
                )
                const tokenPosition =
                  tokenAmount != null && tokenSymbol ? (
                    <div className={DETAIL_ICON_ROW_CLASS}>
                      <TokenIcon symbol={tokenSymbol} size="sm" className={DETAIL_ICON_CLASS} />
                      <span className={cn(DETAIL_FIGURE_CLASS, "min-w-0")}>
                        <FitFigure value={`${amountLabel(tokenAmount, holder.valueUsd)} ${tokenSymbol}`} />
                      </span>
                    </div>
                  ) : null
                return (
                  <tr key={holder.address} className={DETAIL_ROW_CLASS}>
                    <td className={DETAIL_INDEX_CELL_CLASS}>{pageStart + index + 1}</td>
                    <td
                      className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, DETAIL_ADDRESS_CLASS, "overflow-hidden px-2", DETAIL_PIN_BODY)}
                      title={holder.umbrella ? undefined : holder.address}
                    >
                      {holder.umbrella ? (
                        <Link href="/umbrella" className="tap-area-y relative underline-offset-4 [--tap-min:24px] hover:underline">
                          {t("Umbrella")}
                        </Link>
                      ) : (
                        shortAddress(holder.address)
                      )}
                    </td>
                    <PhoneFigureColumnCell className={DETAIL_CELL_CLASS}>
                      {phoneFigure === "amount" && tokenPosition ? (
                        tokenPosition
                      ) : phoneFigure === "value" ? (
                        tokenSymbol ? (
                          <span className={cn(DETAIL_FIGURE_CLASS, "block min-w-0")}>
                            <FitFigure value={compact(holder.valueUsd)} />
                          </span>
                        ) : (
                          usdPosition
                        )
                      ) : phoneFigure === "activity" ? (
                        <span className={DETAIL_MUTED_CLASS} suppressHydrationWarning>
                          {activity}
                        </span>
                      ) : (
                        <span className={DETAIL_FIGURE_CLASS}>{shareLabel(share)}</span>
                      )}
                    </PhoneFigureColumnCell>
                    <td className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_CLASS, "px-2", columns.share.hide)}>
                      <div className="flex items-center gap-3 pr-2">
                        <div className="h-1.5 w-full max-w-[160px] overflow-hidden rounded-full bg-muted">
                          <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(2, share)}%` }} />
                        </div>
                        <span className={cn(DETAIL_FIGURE_CLASS, "w-16 shrink-0")}>{shareLabel(share)}</span>
                      </div>
                    </td>
                    <td
                      className={cn(
                        DETAIL_CELL_CLASS,
                        DETAIL_HOVER_CLASS,
                        "overflow-hidden px-2",
                        columns.amount.hide,
                        !valueColumn &&
                          "lg:max-xl:group-hover:rounded-e-radius-lg",
                      )}
                    >
                      {tokenPosition ?? usdPosition}
                    </td>
                    {valueColumn ? (
                      <td
                        className={cn(
                          DETAIL_CELL_CLASS,
                          DETAIL_HOVER_CLASS,
                          "overflow-hidden px-2",
                          valueColumn.hide,
                          "lg:max-xl:group-hover:rounded-e-radius-lg",
                        )}
                      >
                        {/* Never cut: too long for its column, the value goes compact at full size. */}
                        <span className={cn(DETAIL_FIGURE_MUTED_CLASS, "block min-w-0")}>
                          <FitFigure value={compact(holder.valueUsd)} />
                        </span>
                      </td>
                    ) : null}
                    <td
                      className={cn(DETAIL_CELL_CLASS, DETAIL_HOVER_LAST_CLASS, DETAIL_MUTED_CLASS, "pl-2 pr-4", columns.activity.hide)}
                      suppressHydrationWarning
                    >
                      {activity}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
          <TablePager page={page} pageCount={pageCount} onPageChange={setPage} label={t(copy.pager)} />
        </div>
      )}
    </section>
  )
}
