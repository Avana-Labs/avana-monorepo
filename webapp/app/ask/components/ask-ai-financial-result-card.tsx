"use client"

import Link from "next/link"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { TABLE_HEADER_ROW } from "@/app/lib/ui/table-row-hover"
import { formatDate } from "@/app/lib/format"

export type AskAIFinancialResult = {
  kind: "portfolio" | "borrow_capacity" | "position_risk" | "market" | "pool"
  title: string
  asOf?: number
  freshness?: "fresh" | "stale" | "unavailable"
  metrics: Array<{ label: string; value: string; after?: string }>
  badges?: string[]
  columns?: string[]
  /**
   * `icons`: the row's token (one) or pair (two), drawn before its name as in the app's market lists. `href`: the
   * market's page; the whole row opens it. `tag`: a small label after the name ("Reference": a market of another protocol).
   */
  rows?: Array<{ id: string; cells: string[]; icons?: string[]; href?: string; tag?: string }>
}

/** A wallet amount under Settings → Hide balances: the same dots Portfolio shows. */
export const ASK_AI_AMOUNT_MASK = "••••"

/** The column that holds a rate: shown in the brand colour, as the market lists do. */
const RATE_COLUMN = /rate|apy|apr/i

function RowName({ row }: { row: NonNullable<AskAIFinancialResult["rows"]>[number] }) {
  const [first, second] = row.icons ?? []
  const name = (
    <span className="flex min-w-0 items-center gap-2.5">
      {first && second ? (
        <ActionTokenPairIcon collateralSymbol={first} borrowSymbol={second} size="sm" />
      ) : first ? (
        <ActionTokenIcon symbol={first} size="sm" />
      ) : null}
      <span className="min-w-0 font-medium text-foreground">{row.cells[0]}</span>
      {row.tag ? (
        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground">{row.tag}</span>
      ) : null}
    </span>
  )
  if (!row.href) return name
  return (
    // The link covers the whole row (the row is `relative`), so a click anywhere on it opens the market.
    <Link href={row.href} className="after:absolute after:inset-0 hover:underline" data-testid="ask-ai-result-row-link">
      {name}
    </Link>
  )
}

export function AskAIFinancialResultCard({ result }: { result: AskAIFinancialResult }) {
  return (
    <section
      aria-label={result.title}
      className="w-full overflow-hidden rounded-2xl border border-border/60 bg-card p-4 text-sm shadow-sm shadow-black/[0.02]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-foreground">{result.title}</h3>
        {result.freshness ? (
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-xs capitalize",
              result.freshness === "fresh"
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                : result.freshness === "stale"
                  ? "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  : "bg-muted text-muted-foreground",
            )}
          >
            {result.freshness}
          </span>
        ) : null}
      </div>
      {result.badges?.length ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {result.badges.map((label) => (
            <Badge key={label} variant="secondary">
              {label}
            </Badge>
          ))}
        </div>
      ) : null}
      <dl className="mt-3 grid grid-cols-1 gap-x-5 gap-y-3 sm:grid-cols-2">
        {result.metrics.map((metric, index) => (
          <div
            key={metric.label}
            className={cn(
              "min-w-0 border-t border-border/50 pt-2",
              // Metric 0 is the figure the question actually asked for. Give it
              // the full width and a larger value so the answer reads as the
              // answer instead of sitting flat among its own inputs.
              index === 0 && result.metrics.length > 1 && "sm:col-span-2",
            )}
          >
            <dt className="text-xs text-muted-foreground">{metric.label}</dt>
            <dd
              className={cn(
                "mt-1 flex flex-wrap items-baseline gap-2 font-medium tabular-nums text-foreground",
                index === 0 && "text-xl",
              )}
            >
              <span>{metric.value}</span>
              {metric.after ? <span className="text-muted-foreground">→ {metric.after}</span> : null}
            </dd>
          </div>
        ))}
      </dl>
      {result.columns?.length && result.rows?.length ? (
        <div className="mt-3 overflow-x-auto rounded-xl border border-border/50">
          <table
            className={cn(
              "w-full border-separate border-spacing-0 text-left text-sm",
              result.columns.length > 4 ? "min-w-[32rem]" : "min-w-[20rem]",
            )}
          >
            <thead>
              <tr className={TABLE_HEADER_ROW}>
                {result.columns.map((column) => (
                  <th key={column} scope="col" className="px-3">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => (
                <tr
                  key={row.id}
                  className={cn("[&>td]:border-t [&>td]:border-border/50", row.href && "relative transition-colors hover:bg-muted/50")}
                  data-testid="ask-ai-result-row"
                >
                  {row.cells.map((cell, index) => (
                    <td
                      key={`${row.id}-${index}`}
                      className={cn(
                        "px-3 py-2.5 tabular-nums text-foreground",
                        index > 0 && RATE_COLUMN.test(result.columns?.[index] ?? "") && cell !== "—" && "font-medium text-brand",
                      )}
                    >
                      {index === 0 ? <RowName row={row} /> : cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {result.asOf ? (
        <p className="mt-3 text-xs text-muted-foreground">As of {formatDate(new Date(result.asOf), { dateStyle: "short", timeStyle: "medium" })}</p>
      ) : null}
    </section>
  )
}
