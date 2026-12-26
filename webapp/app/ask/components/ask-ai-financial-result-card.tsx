"use client"

import Link from "next/link"
import { ActionTokenIcon, ActionTokenPairIcon } from "@/app/components/action-page/action-token-icon"
import { cn } from "@/lib/utils"
import { formatDate } from "@/app/lib/format"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AskAIFigureTable, AskAIFitTable } from "./ask-ai-fit-table"
import { currentHref } from "@/app/lib/stored-links"

export type AskAIFinancialResult = {
  kind: "portfolio" | "borrow_capacity" | "position_risk" | "market" | "pool"
  title: string
  asOf?: number
  freshness?: "fresh" | "stale" | "unavailable"
  metrics: Array<{ label: string; value: string; after?: string }>
  badges?: string[]
  columns?: string[]
  rows?: Array<{ id: string; cells: string[]; icons?: string[]; href?: string; tag?: string; premiums?: Record<number, number> }>
}

export const ASK_AI_AMOUNT_MASK = "••••"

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
    <Link href={currentHref(row.href)} className="flex min-w-0 after:absolute after:inset-0 hover:underline" data-testid="ask-ai-result-row-link">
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
  const figureText = (cell: string) =>
    cell.replace(/ at ([\d.,]+\s?[x×])$/, (_, leverage: string) => ` ${t("at {leverage}").replace("{leverage}", leverage)}`)
  const venue = columns.findIndex((column) => /^venue$/i.test(column))
  const names = rows.map((row) => row.cells[0])
  const venueInName = venue > 0 && names.some((name, index) => names.indexOf(name) !== index)
  return (
    <AskAIFitTable
      variant="prose"
      rightFigures={columns.slice(1).flatMap((_, index) => (rows.every((row) => !row.cells[index + 1] || row.cells[index + 1] === "—" || /\d/.test(row.cells[index + 1]!)) ? [index] : []))}
      columns={columns}
      contentKey={JSON.stringify([columns, rows.map((row) => [row.cells, row.tag ?? "", row.premiums ?? {}])])}
      defaultFigure={defaultFigureOf(columns)}
      oneFigureHidden={venueInName ? [venue - 1] : undefined}
      rows={rows.map((row) => ({
        id: row.id,
        testId: "ask-ai-result-row",
        className: cn(row.href && "relative transition-colors hover:bg-muted/40"),
        name: <RowName row={row} />,
        oneFigureName: venueInName && row.cells[venue] ? <RowName row={row} sub={row.cells[venue]} /> : undefined,
        figures: row.cells.slice(1).map((cell, index) => {
          if (!RATE_COLUMN.test(columns[index + 1] ?? "") || cell === "—") return figureText(cell)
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
  const label = (text: string) => {
    const [head = "", ...rest] = text.split(" · ")
    return [t(head), ...rest].join(" · ")
  }
  const title = label(result.title)
  const changes = result.metrics.some((metric) => metric.after)
  const table = result.columns?.length && result.rows?.length ? { columns: result.columns, rows: result.rows } : null
  const notes = [
    ...(result.badges ?? []),
    ...(result.asOf ? [t("As of {date}").replace("{date}", formatDate(new Date(result.asOf), { dateStyle: "short", timeStyle: "medium" }))] : []),
    ...(result.freshness === "stale" ? [t("Stale")] : result.freshness === "unavailable" ? [t("Unavailable")] : []),
  ]
  return (
    <section aria-label={title} className="flex w-full min-w-0 flex-col gap-4 text-sm" data-testid="ask-ai-financial-result">
      {result.metrics.length ? (
        <AskAIFigureTable
          title={title}
          columns={changes ? [t("Now"), t("After")] : [""]}
          contentKey={JSON.stringify([title, result.metrics])}
          rows={result.metrics.map((metric) => ({
            id: metric.label,
            label: label(metric.label),
            values: changes ? [metric.value, metric.after ?? "—"] : [metric.value],
          }))}
        />
      ) : table ? (
        // No figures to head: the title is its own line above the rows.
        <p className="-mb-2 font-medium text-foreground" data-testid="ask-ai-result-title">
          {title}
        </p>
      ) : null}
      {table ? <ResultTable columns={table.columns} rows={table.rows} /> : null}
      {notes.length ? (
        <p className="-mt-2 text-xs text-muted-foreground">
          {notes.map((note, index) => (
            <span key={`${index}-${note}`}>
              {index > 0 ? " · " : null}
              <span>{note}</span>
            </span>
          ))}
        </p>
      ) : null}
    </section>
  )
}
