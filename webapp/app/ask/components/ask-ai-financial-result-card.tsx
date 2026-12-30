"use client"

import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { useContext, useState } from "react"
import { formatDate } from "@/app/lib/format"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AskCard, AskCardRow, HealthMeter } from "./ask-ai-card"
import { AskAIProposalPanelContext } from "./ask-ai-action-proposal"
import { currentHref } from "@/app/lib/stored-links"

export type AskAIResultRow = {
  id: string
  cells: string[]
  icons?: string[]
  /** A Spoke's name, where it titles the row: its exchange's logo stands for it. */
  venue?: string
  href?: string
  tag?: string
  premiums?: Record<number, number>
  /** Health factor before and after a scenario; null where there is no debt. */
  health?: [number | null, number | null]
  /** The action card a tap on the row opens. */
  action?: { product: "lend" | "loop"; kind: "deposit" | "loop"; marketId: string }
}

export type AskAIFinancialResult = {
  kind: "portfolio" | "borrow_capacity" | "position_risk" | "market" | "pool"
  title: string
  /** The one token every row is about, named in the heading where the rows are Spokes. */
  asset?: string
  asOf?: number
  freshness?: "fresh" | "stale" | "unavailable"
  metrics: Array<{ label: string; value: string; after?: string }>
  badges?: string[]
  columns?: string[]
  rows?: AskAIResultRow[]
  /** The same card at other sizes of the price move asked about, smallest first. */
  steps?: Array<{ pct: number; label: string; metrics: AskAIFinancialResult["metrics"]; rows: AskAIResultRow[] }>
}

export const ASK_AI_AMOUNT_MASK = "••••"

/** The figure a row leads with on its right. */
const LEAD_COLUMN = /^(net apy|deposit apy|rate|apy|price|value|health factor)$/i

export function leadColumnOf(columns: readonly string[]): number {
  const named = columns.findIndex((column, index) => index > 0 && LEAD_COLUMN.test(column))
  return named === -1 ? 1 : named
}

const HEALTH_COLUMN = /^health factor$/i

function ResultRows({ columns, rows }: { columns: string[]; rows: AskAIResultRow[] }) {
  const { t } = useTranslation()
  const openProposal = useContext(AskAIProposalPanelContext)
  const figureText = (cell: string) =>
    cell.replace(/ at ([\d.,]+\s?[x×])$/, (_, leverage: string) => ` ${t("at {leverage}").replace("{leverage}", leverage)}`)
  const lead = leadColumnOf(columns)
  const venue = columns.findIndex((column) => /^(venue|category|type)$/i.test(column))
  return (
    <div className="flex flex-col gap-0.5">
      {rows.map((row) => {
        // "WETH / USDT · Uniswap v2": the pair names the row and the rest joins its second line.
        const [name = "", ...rest] = (row.cells[0] ?? "").split(" · ")
        const quiet = columns.flatMap((column, index) => {
          const cell = row.cells[index]
          if (index === 0 || index === lead || !cell || cell === "—") return []
          return [index === venue ? cell : `${t(column)} ${figureText(cell)}`]
        })
        // A rate written with its risk premium ("7.02% APY +0.73–0.88%") puts the premium under the rate.
        const [, figure = "", inline] = /^(.*?)(?: (\+[\d.]+(?:–[\d.]+)?%))?$/.exec(figureText(row.cells[lead] ?? "")) ?? []
        const premium = riskPremiumLabel(row.premiums?.[lead]) ?? inline
        const health = HEALTH_COLUMN.test(columns[lead] ?? "") ? row.health : undefined
        const action = openProposal ? row.action : undefined
        return (
          <AskCardRow
            key={row.id}
            testId="ask-ai-result-row"
            icons={row.icons}
            venue={row.venue}
            title={name}
            wrapTitle={/^proposal$/i.test(columns[0] ?? "")}
            tag={row.tag}
            subtitle={[...rest, ...quiet].join(" / ")}
            metric={figure}
            note={
              health ? (
                <HealthMeter before={health[0]} after={health[1]} />
              ) : premium ? (
                <span className="text-[11px] leading-4 text-success" data-testid="risk-premium-label">
                  {premium}
                </span>
              ) : null
            }
            onSelect={action ? () => openProposal?.({ proposed: true, type: "action", ...action }) : undefined}
            href={row.href ? currentHref(row.href) : undefined}
          />
        )
      })}
    </div>
  )
}

export function AskAIFinancialResultCard({ result }: { result: AskAIFinancialResult }) {
  const { t } = useTranslation()
  const [picked, setPicked] = useState<number | null>(null)
  const label = (text: string) => {
    const [head = "", ...rest] = text.split(" · ")
    return [t(head), ...rest].join(" · ")
  }
  const title = label(result.title)
  const steps = result.steps
  // The slider opens on the move the question asked about: the step whose label is the card's own.
  const asked = steps ? Math.max(0, steps.findIndex((step) => result.title.endsWith(step.label))) : 0
  const step = steps?.[picked ?? asked]
  const metrics = step?.metrics ?? result.metrics
  const rows = step?.rows ?? result.rows
  const table = result.columns?.length && rows?.length ? { columns: result.columns, rows } : null
  const notes = [
    ...(result.badges ?? []),
    ...(result.asOf ? [t("As of {date}").replace("{date}", formatDate(new Date(result.asOf), { dateStyle: "medium", timeStyle: "short" }))] : []),
    ...(result.freshness === "stale" ? [t("Stale")] : result.freshness === "unavailable" ? [t("Unavailable")] : []),
  ]
  return (
    <AskCard
      label={title}
      testId="ask-ai-financial-result"
      title={
        step ? (
          `${t(result.title.split(" · ")[0]!)} · ${step.label}`
        ) : result.asset ? (
          <span className="flex min-w-0 items-center gap-2 text-foreground">
            <ActionTokenIcon symbol={result.asset} size="pill" />
            <span className="truncate">
              {result.asset} · {title}
            </span>
          </span>
        ) : (
          title
        )
      }
      aside={table ? <span className="text-[12px]">{t(table.columns[leadColumnOf(table.columns)] ?? "")}</span> : null}
      footer={
        notes.length
          ? notes.map((note, index) => (
              <span key={`${index}-${note}`}>
                {index > 0 ? " · " : null}
                <span>{note}</span>
              </span>
            ))
          : null
      }
    >
      {steps && steps.length > 1 ? (
        <input
          type="range"
          min={0}
          max={steps.length - 1}
          step={1}
          value={picked ?? asked}
          onChange={(event) => setPicked(Number(event.target.value))}
          aria-label={t("Price change")}
          aria-valuetext={step?.label}
          className="mb-2 block h-6 w-full cursor-pointer px-2 accent-brand"
          data-testid="ask-ai-price-slider"
        />
      ) : null}
      {metrics.length ? (
        <dl className={cn("grid grid-cols-2 gap-x-4 gap-y-3 px-2 py-1 sm:grid-cols-3", table && "mb-2 border-b border-border pb-3")}>
          {metrics.map((metric) => (
            <div key={metric.label} className="min-w-0" data-testid="ask-ai-stat" data-ask-row="">
              <dt className="text-[12px] leading-5 text-muted-foreground">
                {label(metric.label)}
              </dt>
              <dd className="text-[15px] font-medium leading-6 tabular-nums text-foreground">
                {metric.after != null ? (
                  <>
                    <span className="text-muted-foreground">{metric.value}</span>
                    <span aria-hidden className="text-muted-foreground"> → </span>
                    {metric.after}
                  </>
                ) : (
                  metric.value
                )}
                {HEALTH_COLUMN.test(metric.label) && Number.isFinite(Number(metric.after)) && metric.after != null ? (
                  <HealthMeter before={Number(metric.value) || null} after={Number(metric.after)} />
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {table ? <ResultRows columns={table.columns} rows={table.rows} /> : null}
    </AskCard>
  )
}
