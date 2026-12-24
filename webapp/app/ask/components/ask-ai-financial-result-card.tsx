"use client"

import Link from "next/link"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import { formatDate } from "@/app/lib/format"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AskAIFitTable } from "./ask-ai-fit-table"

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
   * `premiums`: by cell index, the risk premium a rate cell's base APY has on top, shown as the green "+X%" under it.
   */
  rows?: Array<{ id: string; cells: string[]; icons?: string[]; href?: string; tag?: string; premiums?: Record<number, number> }>
}

/** A wallet amount under Settings → Hide balances: the same dots Portfolio shows. */
export const ASK_AI_AMOUNT_MASK = "••••"

/** The column that holds a rate: shown in the brand colour, as the market lists do. */
const RATE_COLUMN = /rate|apy|apr/i

type ResultRow = NonNullable<AskAIFinancialResult["rows"]>[number]

function RowName({ row, label = row.cells[0], sub }: { row: ResultRow; label?: string; sub?: string }) {
  const [first, second] = row.icons ?? []
  const name = (
    <span className="flex min-w-0 items-center gap-2.5">
      {first && second ? (
        <ActionTokenPairIcon collateralSymbol={first} borrowSymbol={second} size="sm" />
      ) : first ? (
        <ActionTokenIcon symbol={first} size="sm" />
      ) : null}
      {/* One line, cut with an ellipsis: a long name never stacks (the full name is the tooltip). A venue goes on a
          second line of its own, so rows that share a name still tell apart on a phone (two lines at most). */}
      {sub ? (
        <span className="flex min-w-0 flex-col">
          <span className="min-w-0 truncate font-medium text-foreground" title={label}>
            {label}
          </span>
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={sub}>
            {sub}
          </span>
        </span>
      ) : (
        <span className="min-w-0 truncate font-medium text-foreground" title={label}>
          {label}
        </span>
      )}
      {row.tag ? (
        <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground">{row.tag}</span>
      ) : null}
    </span>
  )
  if (!row.href) return name
  return (
    // The link covers the whole row (the row is `relative`), so a click anywhere on it opens the market.
    <Link href={row.href} className="flex min-w-0 after:absolute after:inset-0 hover:underline" data-testid="ask-ai-result-row-link">
      {name}
    </Link>
  )
}

/** "Value" leads the one-figure table when the card has it (a holdings list); otherwise its first figure. */
function defaultFigureOf(columns: string[]): number {
  const value = columns.slice(1).findIndex((column) => /^value$/i.test(column))
  return value === -1 ? 0 : value
}

function ResultTable({ columns, rows }: { columns: string[]; rows: ResultRow[] }) {
  const { t } = useTranslation()
  // "71.23% at 4.78×": the figures stay, the words between them are the viewer's.
  const figureText = (cell: string) =>
    cell.replace(/ at ([\d.,]+\s?[x×])$/, (_, leverage: string) => ` ${t("at {leverage}").replace("{leverage}", leverage)}`)
  // Rows that share a name and differ only by venue (one asset on several Spokes) read the same in the one-figure
  // table ("USDC · 4.69% borrow" on every row, 22 Dec QA): there the venue joins the name and leaves the menu.
  const venue = columns.findIndex((column) => /^venue$/i.test(column))
  const names = rows.map((row) => row.cells[0])
  const venueInName = venue > 0 && names.some((name, index) => names.indexOf(name) !== index)
  return (
    <AskAIFitTable
      className="mt-3"
      columns={columns}
      contentKey={JSON.stringify([columns, rows.map((row) => [row.cells, row.tag ?? "", row.premiums ?? {}])])}
      defaultFigure={defaultFigureOf(columns)}
      oneFigureHidden={venueInName ? [venue - 1] : undefined}
      rows={rows.map((row) => ({
        id: row.id,
        testId: "ask-ai-result-row",
        className: cn(row.href && "relative transition-colors hover:bg-muted/50"),
        name: <RowName row={row} />,
        oneFigureName: venueInName && row.cells[venue] ? <RowName row={row} sub={row.cells[venue]} /> : undefined,
        figures: row.cells.slice(1).map((cell, index) => {
          if (!RATE_COLUMN.test(columns[index + 1] ?? "") || cell === "—") return figureText(cell)
          // The base APY with the green "+X%" of its risk premium under it, as Portfolio's For you cards show it.
          const premium = riskPremiumLabel(row.premiums?.[index + 1])
          return (
            <>
              <span className="font-medium text-foreground">{figureText(cell)}</span>
              {premium ? (
                <span className="block text-[12px] leading-4 tabular-nums text-success" data-testid="risk-premium-label">
                  {premium}
                </span>
              ) : null}
            </>
          )
        }),
      }))}
    />
  )
}

export function AskAIFinancialResultCard({ result }: { result: AskAIFinancialResult }) {
  const { t } = useTranslation()
  // A title names its subject after " · " ("Stress test · ETH -20%"): the label is translated, the subject kept.
  const label = (text: string) => {
    const [head = "", ...rest] = text.split(" · ")
    return [t(head), ...rest].join(" · ")
  }
  const title = label(result.title)
  return (
    <section
      aria-label={title}
      className="w-full overflow-hidden rounded-2xl border border-border/60 bg-card p-4 text-sm shadow-sm shadow-black/[0.02]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium text-foreground">{title}</h3>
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
            {t(result.freshness === "fresh" ? "Fresh" : result.freshness === "stale" ? "Stale" : "Unavailable")}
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
            <dt className="text-xs text-muted-foreground">{label(metric.label)}</dt>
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
      {result.columns?.length && result.rows?.length ? <ResultTable columns={result.columns} rows={result.rows} /> : null}
      {result.asOf ? (
        <p className="mt-3 text-xs text-muted-foreground">
          {t("As of {date}").replace("{date}", formatDate(new Date(result.asOf), { dateStyle: "short", timeStyle: "medium" }))}
        </p>
      ) : null}
    </section>
  )
}
