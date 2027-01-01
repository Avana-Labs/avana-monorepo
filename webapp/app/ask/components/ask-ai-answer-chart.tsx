"use client"

import { useId } from "react"
import { formatDate, formatPercent } from "@/app/lib/format"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { AskAIAnswerChart } from "../answer-charts"
import { AskCard, AskCardIcons, marketIcons } from "./ask-ai-card"

/** Quiet tones from the brand colour down to grey, one a slice or series. */
const TONES = ["#978EFF", "#BAB7FF", "#6F66D9", "#8A8F98", "#C9CCD1", "#4B4F57"]
const usd = (value: number) => formatActionUsd(value, { compact: Math.abs(value) >= 10_000, exact: Math.abs(value) < 10_000 })

function PieChart({ chart }: { chart: Extract<AskAIAnswerChart, { kind: "pie" }> }) {
  const { t } = useTranslation()
  const total = chart.slices.reduce((sum, slice) => sum + slice.value, 0)
  const R = 42
  const C = 2 * Math.PI * R
  let offset = 0
  return (
    <div className="flex items-center gap-5 px-2 py-2 max-sm:flex-col max-sm:items-stretch" data-testid="ask-ai-pie-chart">
      <svg viewBox="0 0 100 100" role="img" aria-label={t(chart.title)} className="size-28 shrink-0 -rotate-90 max-sm:self-center">
        <circle cx="50" cy="50" r={R} fill="none" stroke="hsl(var(--border))" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {chart.slices.map((slice, index) => {
          const length = (slice.value / total) * C
          const drawn = (
            <circle
              key={slice.label}
              cx="50"
              cy="50"
              r={R}
              fill="none"
              stroke={TONES[index % TONES.length]}
              strokeWidth="9"
              strokeDasharray={`${Math.max(0, length - 0.8)} ${C}`}
              strokeDashoffset={-offset}
            />
          )
          offset += length
          return drawn
        })}
      </svg>
      <ul className="flex min-w-0 flex-1 flex-col gap-1.5 text-[13px] leading-5">
        {chart.slices.map((slice, index) => (
          <li key={slice.label} className="flex min-w-0 items-center gap-2" data-testid="ask-ai-pie-slice">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: TONES[index % TONES.length] }} />
            <span className="min-w-0 flex-1 truncate text-foreground">{t(slice.label)}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatPercent((slice.value / total) * 100, { dp: 1 })}</span>
            {chart.hideAmounts ? null : <span className="w-24 shrink-0 text-end font-medium tabular-nums text-foreground">{usd(slice.value)}</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}

const W = 320
const H = 160
const PAD = { left: 8, right: 8, top: 10, bottom: 22 }

function AreaChart({ chart }: { chart: Extract<AskAIAnswerChart, { kind: "area" }> }) {
  const { t } = useTranslation()
  const gradient = useId().replace(/:/g, "")
  const values = chart.points.map((point) => point.v)
  const min = Math.min(...values)
  const max = Math.max(...values)
  const span = max - min || Math.abs(max) || 1
  const x = (index: number) => PAD.left + (index / Math.max(1, chart.points.length - 1)) * (W - PAD.left - PAD.right)
  const y = (value: number) => PAD.top + (1 - (value - (min - span * 0.08)) / (span * 1.16)) * (H - PAD.top - PAD.bottom)
  const line = chart.points.map((point, index) => `${index ? "L" : "M"} ${x(index)} ${y(point.v)}`).join(" ")
  const last = chart.points.at(-1)!
  const shown = (value: number) => (chart.unit === "pct" ? formatPercent(value) : usd(value))
  const firstT = chart.points[0]?.t
  return (
    <div className="flex flex-col gap-2 px-2 py-1" data-testid="ask-ai-area-chart">
      <span className="text-[22px] leading-7 tabular-nums text-foreground">{shown(last.v)}</span>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chart.title} className="h-40 w-full overflow-visible" preserveAspectRatio="none">
        <defs>
          <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={TONES[0]} stopOpacity="0.22" />
            <stop offset="100%" stopColor={TONES[0]} stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1={0} x2={W} y1={H - PAD.bottom} y2={H - PAD.bottom} stroke="hsl(var(--border))" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <path d={`${line} L ${x(chart.points.length - 1)} ${H - PAD.bottom} L ${x(0)} ${H - PAD.bottom} Z`} fill={`url(#${gradient})`} />
        <path d={line} fill="none" stroke={TONES[0]} strokeWidth="1" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      {firstT !== undefined && last.t !== undefined ? (
        <div className="flex justify-between text-[12px] leading-4 tabular-nums text-muted-foreground" aria-label={t("Time range")}>
          <span>{formatDate(new Date(firstT), { month: "short", day: "numeric" })}</span>
          <span>{formatDate(new Date(last.t), { month: "short", day: "numeric" })}</span>
        </div>
      ) : null}
    </div>
  )
}

function ScatterChart({ chart }: { chart: Extract<AskAIAnswerChart, { kind: "scatter" }> }) {
  const { t } = useTranslation()
  // Size spans orders of magnitude: it is read on a log scale, APY on a plain one.
  const xs = chart.points.map((point) => Math.log10(point.x))
  const ys = chart.points.map((point) => point.y)
  const [xMin, xMax] = [Math.min(...xs), Math.max(...xs)]
  const [yMin, yMax] = [Math.min(0, ...ys), Math.max(...ys)]
  const sx = (value: number) => PAD.left + ((Math.log10(value) - xMin) / (xMax - xMin || 1)) * (W - PAD.left - PAD.right - 40) + 20
  const sy = (value: number) => PAD.top + (1 - (value - yMin) / (yMax - yMin || 1)) * (H - PAD.top - PAD.bottom)
  return (
    <div className="flex flex-col gap-2 px-2 py-1" data-testid="ask-ai-scatter-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t(chart.title)} className="h-40 w-full overflow-visible">
        <line x1={PAD.left} x2={W - PAD.right} y1={H - PAD.bottom} y2={H - PAD.bottom} stroke="hsl(var(--border))" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        <line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={H - PAD.bottom} stroke="hsl(var(--border))" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {chart.points.map((point, index) => (
          <g key={point.label}>
            <title>{`${point.label}: ${formatPercent(point.y)} APY, ${usd(point.x)}`}</title>
            <circle cx={sx(point.x)} cy={sy(point.y)} r="3.5" fill={TONES[index % TONES.length]} fillOpacity="0.85" stroke="hsl(var(--background))" strokeWidth="1" />
          </g>
        ))}
        <text x={W - PAD.right} y={H - 6} textAnchor="end" className="fill-muted-foreground text-[11px]">
          {t("Size")}
        </text>
        <text x={PAD.left + 4} y={PAD.top + 2} className="fill-muted-foreground text-[11px]">
          {t("APY")}
        </text>
      </svg>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] leading-4 max-sm:grid-cols-1">
        {chart.points.map((point, index) => (
          <li key={point.label} className="flex min-w-0 items-center gap-1.5" data-testid="ask-ai-scatter-point">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: TONES[index % TONES.length] }} />
            <span className="min-w-0 flex-1 truncate text-foreground">{point.label}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{`${formatPercent(point.y)} · ${usd(point.x)}`}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** The room, in the chart's units, either side of the radar for its axis names. */
export const RADAR_LABEL_ROOM = 38

function RadarChart({ chart }: { chart: Extract<AskAIAnswerChart, { kind: "radar" }> }) {
  const { t } = useTranslation()
  const size = 200
  const center = size / 2
  const radius = 70
  // Each axis is scaled to the largest value among the markets compared.
  const peaks = chart.axes.map((_, axis) => Math.max(...chart.series.map((series) => series.values[axis] ?? 0), 1e-9))
  const point = (axis: number, share: number) => {
    const angle = (Math.PI * 2 * axis) / chart.axes.length - Math.PI / 2
    return [center + Math.cos(angle) * radius * share, center + Math.sin(angle) * radius * share] as const
  }
  const shown = (axis: number, value: number | null) =>
    value === null ? "—" : chart.axes[axis] === "Size" ? usd(value) : formatPercent(value)
  // Room either side for the axis names, which run outward from their corner, so a long one ("Utilization") is never cut.
  const side = RADAR_LABEL_ROOM
  return (
    <div className="flex items-center gap-4 px-2 py-1 max-sm:flex-col max-sm:items-stretch" data-testid="ask-ai-radar-chart">
      <svg
        viewBox={`${-side} 0 ${size + side * 2} ${size}`}
        role="img"
        aria-label={t(chart.title)}
        className="h-48 w-[17.25rem] max-w-full shrink-0 max-sm:self-center"
      >
        {[0.5, 1].map((ring) => (
          <polygon
            key={ring}
            points={chart.axes.map((_, axis) => point(axis, ring).join(",")).join(" ")}
            fill="none"
            stroke="hsl(var(--border))"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {chart.axes.map((axis, index) => {
          const [ex, ey] = point(index, 1)
          const [lx, ly] = point(index, 1.14)
          const across = Math.cos((Math.PI * 2 * index) / chart.axes.length - Math.PI / 2)
          const anchor = across > 0.3 ? "start" : across < -0.3 ? "end" : "middle"
          return (
            <g key={axis}>
              <line x1={center} y1={center} x2={ex} y2={ey} stroke="hsl(var(--border))" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <text x={lx} y={ly} textAnchor={anchor} dominantBaseline="middle" className="fill-muted-foreground text-[10px]">
                {t(axis)}
              </text>
            </g>
          )
        })}
        {chart.series.map((series, index) => (
          <polygon
            key={series.label}
            points={series.values.map((value, axis) => point(axis, (value ?? 0) / peaks[axis]!).join(",")).join(" ")}
            fill={TONES[index % TONES.length]}
            fillOpacity="0.12"
            stroke={TONES[index % TONES.length]}
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      <ul className="flex min-w-0 flex-1 flex-col gap-2 text-[12px] leading-4">
        {chart.series.map((series, index) => (
          <li key={series.label} className="min-w-0" data-testid="ask-ai-radar-series">
            <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium leading-5 text-foreground">
              <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: TONES[index % TONES.length] }} />
              <span className="truncate">{series.label}</span>
            </span>
            {/* Each figure whole on its line: a narrow card wraps them, never cuts the last off. */}
            <span className="flex flex-wrap gap-x-2.5 gap-y-0.5 tabular-nums text-muted-foreground" data-testid="ask-ai-radar-figures">
              {chart.axes.map((axis, at) => (
                <span key={axis} className="whitespace-nowrap">{`${t(axis)} ${shown(at, series.values[at] ?? null)}`}</span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function BarChart({ chart }: { chart: Extract<AskAIAnswerChart, { kind: "bar" }> }) {
  const { t } = useTranslation()
  const peak = Math.max(...chart.bars.map((bar) => Math.abs(bar.value)), 1e-9)
  const total = chart.bars.reduce((sum, bar) => sum + bar.value, 0)
  // Hidden balances: each holding's share of the whole, never its amount.
  const shown = (value: number) =>
    chart.hideAmounts ? formatPercent((value / (total || 1)) * 100, { dp: 1 }) : chart.unit === "pct" ? formatPercent(value) : usd(value)
  return (
    <ul aria-label={t(chart.title)} className="flex flex-col gap-1 px-2 py-1" data-testid="ask-ai-bar-chart">
      {chart.bars.map((bar) => (
        <li key={bar.label} className="flex min-w-0 items-center gap-3 py-1 max-sm:gap-2" data-testid="ask-ai-bar">
          <span className="flex w-[34%] min-w-0 shrink-0 items-center gap-2 sm:w-44">
            <AskCardIcons symbols={marketIcons(bar.label)} hug />
            <span className="min-w-0 truncate text-[13px] leading-5 text-foreground" title={bar.label}>
              {bar.label}
            </span>
          </span>
          {/* The bar's length is its share of the largest figure; a negative one is drawn grey. */}
          <span aria-hidden className="relative h-2 min-w-0 flex-1">
            <span
              className="absolute inset-y-0 start-0 rounded-[2px]"
              style={{ width: `${Math.max(1.5, (Math.abs(bar.value) / peak) * 100)}%`, backgroundColor: bar.value < 0 ? TONES[3] : TONES[0] }}
              data-testid="ask-ai-bar-fill"
            />
          </span>
          <span dir="ltr" className="w-[4.75rem] shrink-0 text-end text-[13px] font-medium leading-5 tabular-nums text-foreground">
            {shown(bar.value)}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** A pie, area, radar, scatter or bar chart in an answer, in the same card frame and thin lines as the other charts. */
export function AskAIAnswerChartCard({ chart }: { chart: AskAIAnswerChart }) {
  const { t } = useTranslation()
  return (
    <AskCard label={t(chart.title)} title={t(chart.title)} testId="ask-ai-answer-chart">
      {chart.kind === "pie" ? (
        <PieChart chart={chart} />
      ) : chart.kind === "bar" ? (
        <BarChart chart={chart} />
      ) : chart.kind === "area" ? (
        <AreaChart chart={chart} />
      ) : chart.kind === "scatter" ? (
        <ScatterChart chart={chart} />
      ) : (
        <RadarChart chart={chart} />
      )}
    </AskCard>
  )
}
