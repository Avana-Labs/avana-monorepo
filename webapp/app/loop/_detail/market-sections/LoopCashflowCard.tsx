"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { SectionCard } from "@/app/borrow/_detail/ui"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useLoopPositionCashflow } from "@/app/lib/loop-system/use-loop-cashflow"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"

type Row = { id: string; label: string; market: string; position: string; highlighted?: boolean; note?: string }

const pct = (fraction: number) => (Number.isFinite(fraction) ? `${(fraction * 100).toFixed(2)}%` : "—")

/**
 * The market's cash flow and, when the wallet holds a loop here, the position's own. Every line stands apart: swap
 * fees earned, donations (one-off, outside the recurring APR, only those attributed to the NFT), borrow interest
 * (separate from the debt principal) and one-time execution costs, the loops' own swap fees included.
 */
export function LoopCashflowCard({ detail }: { detail: Pick<LoopMarketDetail, "cashflow" | "market"> }) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const session = useLoopSessionContextOptional()
  const position = React.useMemo(
    () => session?.positions.find((entry) => entry.marketSlug === detail.market.id) ?? null,
    [detail.market.id, session?.positions],
  )
  const cashflow = useLoopPositionCashflow(position ? detail.market : null, position)
  const { cashflow: market } = detail
  const usd = (value: number | null | undefined) => (value == null || !Number.isFinite(value) ? "—" : compact(value))
  const mine = (value: number | undefined) => (cashflow && value !== undefined ? usd(value) : "—")

  const rows: Row[] = [
    { id: "swap-fee-apr", label: t("Swap fee APR"), market: pct(market.swapFeeApr), position: "—", highlighted: true },
    { id: "borrow-apr", label: t("Borrow APR"), market: pct(market.borrowApr), position: "—" },
    {
      id: "net-apy",
      label: t("Net APY at max leverage"),
      market: pct(detail.market.netApyAtMax),
      position: "—",
      highlighted: true,
    },
    {
      id: "swap-fees",
      label: t("Swap fees earned"),
      market: usd(market.swapFeesUsd30d),
      position: mine(cashflow?.swapFeesUsd),
    },
    {
      id: "donations",
      label: t("Donations (one-off)"),
      market: usd(market.donationsUsd30d),
      position: mine(cashflow?.donationsUsd),
      note:
        cashflow && !cashflow.donationsVerified
          ? t("Only donations whose share could be verified are shown.")
          : undefined,
    },
    { id: "borrow-interest", label: t("Borrow interest"), market: "—", position: mine(cashflow?.borrowInterestUsd) },
    { id: "debt-principal", label: t("Debt principal"), market: "—", position: mine(cashflow?.debtPrincipalUsd) },
    {
      id: "execution-costs",
      label: t("Execution costs (one-time)"),
      market: "—",
      position: mine(cashflow?.executionCostsUsd),
    },
  ]

  return (
    <SectionCard title={t("Cashflow breakdown")} chrome="plain" bodyClassName="p-0">
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-[13px]">
          <colgroup>
            <col className="w-[50%]" />
            <col className="w-[25%]" />
            <col className="w-[25%]" />
          </colgroup>
          <thead>
            <tr className="bg-table-header text-left text-[14px] font-normal text-muted-foreground [&>th]:h-11 [&>th:first-child]:rounded-l-lg [&>th:first-child]:pl-3 [&>th:last-child]:rounded-r-lg [&>th:last-child]:pr-3">
              <th className="pb-2 pt-3">{t("Line")}</th>
              <th className="pb-2 pt-3 text-right">{t("30 Days")}</th>
              <th className="pb-2 pt-3 text-right">{t("Your position")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => (
              <tr
                key={row.id}
                className={cn("transition-colors hover:bg-hover", row.highlighted ? "bg-surface-inset/40" : undefined)}
              >
                <th scope="row" className="py-2.5 text-left text-[14px] font-normal text-muted-foreground">
                  {row.label}
                  {row.note ? <span className="block text-[12px] text-muted-foreground/80">{row.note}</span> : null}
                </th>
                <td
                  className={cn(
                    "py-2.5 text-right font-data font-medium tabular-nums",
                    row.highlighted ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.market}
                </td>
                <td
                  className={cn(
                    "py-2.5 text-right font-data font-medium tabular-nums",
                    row.highlighted ? "text-foreground" : "text-muted-foreground",
                  )}
                >
                  {row.position}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-[12px] leading-5 text-muted-foreground">
        {t("Rates are recurring. Donations and execution costs are one-off and never part of the APY.")}
      </p>
    </SectionCard>
  )
}
