"use client"

import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { useContext, useState } from "react"
import { fixedDigits } from "@/app/lib/format"
import { useAppSettings } from "@/app/lib/settings/app-settings"
import { HealthBar } from "@/app/components/site-chrome/notifications-panel"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AskCard, AskCardIcons, AskCardRow, HealthMeter } from "./ask-ai-card"
import { AskAIProposalPanelContext } from "./ask-ai-action-proposal"
import { currentHref } from "@/app/lib/stored-links"
import type { AskAIHoldingButton } from "../ask-ai-holding-links"
import { AskAIHoldingsTable } from "./ask-ai-holdings-table"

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
  /** A holding's button and its ⋯ menu, as the Portfolio's row for it. */
  button?: AskAIHoldingButton
  /** A wallet token: its Earn APY, and its Deposit where Earn takes it, come from the Earn markets, as on the Portfolio. */
  walletToken?: string
}

/** The holdings card's columns, the Portfolio's: the asset with its kind under it, then its APY, balance and value. */
export const ASK_AI_HOLDINGS_COLUMNS = ["Asset", "Type", "APY", "Balance", "Value"] as const

const isHoldingsTable = (result: AskAIFinancialResult) =>
  result.kind === "portfolio" &&
  result.columns?.length === ASK_AI_HOLDINGS_COLUMNS.length &&
  result.columns.every((column, index) => column === ASK_AI_HOLDINGS_COLUMNS[index])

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
  /** The one position the figures are about, named above them with its health factor. */
  position?: { icons?: string[]; title: string; tag?: string; subtitle?: string; healthFactor: number | null }
}

/** One position: its pair, version and health factor, on the notifications' health bar. */
function PositionHealth({ position }: { position: NonNullable<AskAIFinancialResult["position"]> }) {
  const { t } = useTranslation()
  const alertBelow = useAppSettings().alerts.healthFactorBelow
  const hf = position.healthFactor
  return (
    <div className="mb-2 border-b border-border px-0 pb-3" data-testid="ask-ai-risk-position">
      {/* Plain text, never a button: the venue line stays on one line and opens nothing. */}
      <div className="flex w-full min-w-0 items-center gap-3 px-2 py-2 max-sm:gap-2">
        <AskCardIcons symbols={position.icons} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 truncate text-[14px] font-medium leading-5 text-foreground max-sm:text-[13px]">{position.title}</span>
            {position.tag ? (
              <span className="shrink-0 rounded-full bg-field-bottom px-2 py-0.5 text-[10px] font-medium leading-4 text-muted-foreground">{position.tag}</span>
            ) : null}
          </span>
          {position.subtitle ? <span className="block truncate text-[12px] leading-5 text-muted-foreground">{position.subtitle}</span> : null}
        </span>
        <span className="flex shrink-0 flex-col items-end text-[13px] font-medium leading-5 tabular-nums text-foreground">
          {hf === null ? "∞" : fixedDigits(hf, 2)}
          <span className="text-[11px] font-normal leading-4 text-muted-foreground">{t("Health factor")}</span>
        </span>
      </div>
      <div className="px-2">
        <HealthBar value={hf} alertBelow={alertBelow} t={t} />
      </div>
    </div>
  )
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
        // The venue first: a phone keeps only the first fact, and rows of one token read "GHO / Borrowed $X" with no market.
        const quiet = columns
          .flatMap((column, index) => {
            const cell = row.cells[index]
            if (index === 0 || index === lead || !cell || cell === "—") return []
            return [{ venue: index === venue, text: index === venue ? cell : `${t(column)} ${figureText(cell)}` }]
          })
          .sort((a, b) => Number(b.venue) - Number(a.venue))
          .map((fact) => fact.text)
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
            // Each fact apart, so a phone's first one is a whole pair ("WETH / wstETH"), never its first token.
            subtitle={[...rest, ...quiet]}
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
  // The holdings read as the Portfolio's tables: their own header names the columns.
  const holdings = table && isHoldingsTable(result) ? table.rows : null
  const notes = [
    ...(result.badges ?? []),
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
      aside={table && !holdings ? <span className="text-[12px]">{t(table.columns[leadColumnOf(table.columns)] ?? "")}</span> : null}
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
      {result.position ? <PositionHealth position={result.position} /> : null}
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
      {holdings ? <AskAIHoldingsTable rows={holdings} /> : table ? <ResultRows columns={table.columns} rows={table.rows} /> : null}
    </AskCard>
  )
}
