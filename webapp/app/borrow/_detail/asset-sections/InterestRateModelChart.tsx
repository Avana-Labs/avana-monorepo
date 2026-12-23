"use client"

import * as React from "react"
import { apyCurve, type InterestRateCurve, type InterestRateModelProbe } from "@/app/lib/borrow-detail/interest-rate-curve"
import { aprToApyPct } from "@/app/lib/rates/aave-reference"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { borrowApyPct, formatCompactUsd } from "@/app/lib/borrow-market-rows"
import { cn } from "@/lib/utils"
import { formatPercent } from "@/app/lib/format"

const X_TICKS = [0, 25, 50, 75, 100]
/** Size before the chart is measured; once measured, one SVG unit is one CSS pixel. */
const DEFAULT_W = 640
const DEFAULT_H = 300
/** Axis and marker label size in CSS pixels, so the labels read the same at every chart width. */
const LABEL_PX = 12
/** Approximate width of one label character at LABEL_PX, to keep marker labels inside the chart. */
const LABEL_CHAR_PX = 6.8

/** A marker chip's height and inner padding (CSS pixels). */
const CHIP_H = 20
const CHIP_PAD = 8
/** Gap between two chip rows, and between the chips and the plot. */
const CHIP_GAP = 6

/** An axis tick as text: "0%", "2.5%", "300%"; never "166.67%". */
function tickLabel(value: number): string {
  return `${Number(value.toFixed(1))}%`
}

function textWidth(text: string): number {
  return text.length * LABEL_CHAR_PX
}

/**
 * The plot's frame inside a chart of `width` × `height` pixels: a left gutter as wide as the longest APR tick, the
 * marker chips' rows above the plot and the utilization ticks below, so no label overlaps another or leaves the chart.
 */
function plotFrame(width: number, height: number, yLabels: readonly string[], chipRows: number) {
  const gutter = Math.ceil(Math.max(...yLabels.map(textWidth), textWidth("0%"))) + 10
  // + half a label's height, so the top APR tick never touches the chips' last row.
  const top = chipRows * (CHIP_H + CHIP_GAP) + CHIP_GAP + LABEL_PX / 2 + 4
  return { left: gutter, right: Math.max(gutter + 48, width - 10), top, bottom: Math.max(top + 48, height - 26) }
}

type PlotFrame = ReturnType<typeof plotFrame>

function plotX(utilization: number, frame: PlotFrame) {
  return frame.left + (utilization / 100) * (frame.right - frame.left)
}

function plotY(apr: number, maxApr: number, frame: PlotFrame) {
  return frame.bottom - (apr / Math.max(maxApr, 1e-9)) * (frame.bottom - frame.top)
}

/** A marker chip centred on its line's x, kept inside the chart's width. */
function chipBox(x: number, text: string, width: number) {
  const w = textWidth(text) + CHIP_PAD * 2
  const left = Math.min(Math.max(0, x - w / 2), Math.max(0, width - w))
  return { left, w }
}

function snapUtilization(raw: number) {
  return Math.round(Math.min(100, Math.max(0, raw)) * 10) / 10
}

function aprAlongCurve(curve: InterestRateCurve, utilization: number): number {
  const lo = Math.floor(utilization)
  const hi = Math.ceil(utilization)
  const lowApr = curve.points.find((point) => point.utilization === lo)?.apr
  const highApr = curve.points.find((point) => point.utilization === hi)?.apr
  if (lowApr == null) return highApr ?? 0
  if (highApr == null || lo === hi) return lowApr
  return lowApr + (highApr - lowApr) * (utilization - lo)
}

type Props = {
  curve: InterestRateCurve
  currentUtilization: number
  probe: InterestRateModelProbe | null
  onProbeUtilization: (utilizationPct: number | null) => void
  className?: string
}

export function InterestRateModelChart({ curve: aprCurve, currentUtilization, probe, onProbeUtilization, className }: Props) {
  const { t } = useTranslation()
  // The line, the axis and the hover in one unit, the APY the page's rates quote (the curve is the on-chain APR).
  const curve = React.useMemo(() => apyCurve(aprCurve), [aprCurve])
  const shellRef = React.useRef<HTMLDivElement | null>(null)
  const plotRef = React.useRef<HTMLDivElement | null>(null)
  // The SVG is drawn at the plot's own pixel size, so its labels keep their CSS size on a phone instead of shrinking
  // with a scaled viewBox.
  const [size, setSize] = React.useState({ width: DEFAULT_W, height: DEFAULT_H })
  React.useEffect(() => {
    const node = plotRef.current
    if (!node || typeof ResizeObserver === "undefined") return
    const measure = () => {
      const { width, height } = node.getBoundingClientRect()
      if (width > 0 && height > 0) {
        setSize((prev) =>
          Math.round(prev.width) === Math.round(width) && Math.round(prev.height) === Math.round(height)
            ? prev
            : { width, height },
        )
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const yLabels = React.useMemo(() => curve.yTicks.map(tickLabel), [curve.yTicks])
  const optimalLabel = `${t("Optimal")} ${tickLabel(curve.optimalUtilization)}`
  const currentLabel = t("Current {value}%").replace(
    "{value}",
    formatPercent(currentUtilization, { dp: 2 }).replace("%", ""),
  )
  // One chip row when "Optimal" and "Current" sit apart; a second row for "Current" when they would touch.
  const frame = React.useMemo(() => {
    const oneRow = plotFrame(size.width, size.height, yLabels, 1)
    const optimal = chipBox(plotX(curve.optimalUtilization, oneRow), optimalLabel, size.width)
    const current = chipBox(plotX(curve.currentUtilization, oneRow), currentLabel, size.width)
    const apart =
      optimal.left + optimal.w + CHIP_GAP <= current.left || current.left + current.w + CHIP_GAP <= optimal.left
    return apart ? oneRow : plotFrame(size.width, size.height, yLabels, 2)
  }, [currentLabel, curve.currentUtilization, curve.optimalUtilization, optimalLabel, size.height, size.width, yLabels])
  const chipRows = frame.top > 2 * (CHIP_H + CHIP_GAP) ? 2 : 1

  const pathD = React.useMemo(
    () =>
      curve.points
        .map((point, index) => {
          const x = plotX(point.utilization, frame)
          const y = plotY(point.apr, curve.maxApr, frame)
          return `${index === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`
        })
        .join(" "),
    [curve, frame],
  )

  const areaD = `${pathD} L${frame.right.toFixed(2)} ${frame.bottom.toFixed(2)} L${frame.left.toFixed(2)} ${frame.bottom.toFixed(2)} Z`
  const gradientId = React.useId().replace(/:/g, "")

  const currentX = plotX(curve.currentUtilization, frame)
  const currentY = plotY(aprAlongCurve(curve, curve.currentUtilization), curve.maxApr, frame)
  const optimalX = plotX(curve.optimalUtilization, frame)
  const optimalChip = chipBox(optimalX, optimalLabel, size.width)
  const currentChip = chipBox(currentX, currentLabel, size.width)
  const chipY = (row: number) => CHIP_GAP / 2 + row * (CHIP_H + CHIP_GAP)

  const hoverUtil = probe?.utilizationPct ?? null
  const hoverX = hoverUtil == null ? null : plotX(hoverUtil, frame)
  const hoverY = hoverUtil == null || probe == null ? null : plotY(aprToApyPct(probe.borrowAprPct), curve.maxApr, frame)

  const setPointerUtilization = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    // One SVG unit is one pixel of the measured plot; scale in case the box changed since the last measure.
    const scale = rect.width > 0 ? size.width / rect.width : 1
    const x = (event.clientX - rect.left) * scale
    const ratio = Math.min(1, Math.max(0, (x - frame.left) / Math.max(1, frame.right - frame.left)))
    onProbeUtilization(snapUtilization(ratio * 100))
  }

  const clearPointer = () => onProbeUtilization(null)

  const tooltipLeftPct =
    hoverX == null ? 50 : Math.min(86, Math.max(14, ((hoverX - frame.left) / (frame.right - frame.left)) * 100))

  return (
    <div
      ref={shellRef}
      // No grey box: the plot sits on the card itself, as Aave draws it (Josue, 22 Dec 2026).
      className={cn("relative min-w-0", className)}
      data-testid="interest-rate-model-chart"
    >
      <div
        ref={plotRef}
        className="relative h-[260px] w-full cursor-crosshair touch-none sm:h-[300px] lg:h-full lg:min-h-[300px]"
        onPointerMove={setPointerUtilization}
        onPointerLeave={clearPointer}
        onPointerDown={setPointerUtilization}
      >
        <svg
          viewBox={`0 0 ${size.width} ${size.height}`}
          // Left to right in an Arabic page too, so the axis labels stay inside the chart.
          className="pointer-events-none absolute inset-0 h-full w-full select-none [direction:ltr]"
          role="img"
          aria-label={t("Borrow APY versus utilization")}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="hsl(var(--brand))" stopOpacity={0.18} />
              <stop offset="100%" stopColor="hsl(var(--brand))" stopOpacity={0} />
            </linearGradient>
          </defs>

          {curve.yTicks.map((tick, index) => {
            const y = plotY(tick, curve.maxApr, frame)
            return (
              <g key={`y-${tick}`}>
                <line
                  x1={frame.left}
                  x2={frame.right}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={tick === 0 ? 0.2 : 0.07}
                  className="text-foreground"
                />
                <text
                  x={frame.left - 8}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={LABEL_PX}
                  className="fill-muted-foreground tabular-nums"
                >
                  {yLabels[index]}
                </text>
              </g>
            )
          })}

          {X_TICKS.map((tick) => (
            <text
              key={`x-${tick}`}
              x={plotX(tick, frame)}
              y={size.height - 6}
              textAnchor={tick === 100 ? "end" : tick === 0 ? "start" : "middle"}
              fontSize={LABEL_PX}
              className="fill-muted-foreground tabular-nums"
            >
              {tick}%
            </text>
          ))}

          <path d={areaD} fill={`url(#${gradientId})`} stroke="none" />
          <path
            d={pathD}
            fill="none"
            className="text-[hsl(var(--brand))]"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          <line
            x1={optimalX}
            x2={optimalX}
            y1={chipY(0) + CHIP_H}
            y2={frame.bottom}
            stroke="currentColor"
            strokeOpacity={0.3}
            strokeWidth={1}
            strokeDasharray="4 4"
            className="text-foreground"
          />
          <line
            x1={currentX}
            x2={currentX}
            y1={chipY(chipRows - 1) + CHIP_H}
            y2={frame.bottom}
            stroke="hsl(var(--brand))"
            strokeWidth={1}
            strokeDasharray="4 4"
          />
          <circle
            cx={currentX}
            cy={currentY}
            r={4.5}
            className="fill-[hsl(var(--brand))] stroke-background"
            strokeWidth={2}
          />

          {hoverX != null && hoverY != null ? (
            <>
              <line
                x1={hoverX}
                x2={hoverX}
                y1={frame.top}
                y2={frame.bottom}
                stroke="currentColor"
                strokeOpacity={0.45}
                strokeWidth={1.25}
                className="text-foreground"
              />
              <circle
                cx={hoverX}
                cy={hoverY}
                r={5}
                className="fill-[hsl(var(--brand))] stroke-background"
                strokeWidth={2}
              />
            </>
          ) : null}

          {/* The markers' chips above the plot, each over its line and inside the chart: "Optimal 45%" in grey,
              "Current 1.33%" in the brand colour, on a second row only when the two would touch. */}
          <g data-testid="irm-chip-optimal">
            <rect
              x={optimalChip.left}
              y={chipY(0)}
              width={optimalChip.w}
              height={CHIP_H}
              rx={CHIP_H / 2}
              className="fill-background stroke-border"
              strokeWidth={1}
            />
            <text
              x={optimalChip.left + optimalChip.w / 2}
              y={chipY(0) + CHIP_H / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={LABEL_PX}
              className="fill-muted-foreground font-medium tabular-nums"
            >
              {optimalLabel}
            </text>
          </g>
          <g data-testid="irm-chip-current">
            <rect
              x={currentChip.left}
              y={chipY(chipRows - 1)}
              width={currentChip.w}
              height={CHIP_H}
              rx={CHIP_H / 2}
              className="fill-[hsl(var(--brand))]"
            />
            <text
              x={currentChip.left + currentChip.w / 2}
              y={chipY(chipRows - 1) + CHIP_H / 2}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={LABEL_PX}
              className="fill-white font-medium tabular-nums"
            >
              {currentLabel}
            </text>
          </g>
        </svg>

        {probe && hoverX != null ? (
          <div
            className="pointer-events-none absolute z-10 min-w-[168px] -translate-x-1/2 rounded-radius-md border border-border bg-background/95 px-3 py-2.5 shadow-sm backdrop-blur-sm dark:border-white/10 dark:bg-background/90"
            // Under the chips, so a hover never covers "Optimal" or "Current".
            style={{ left: `${tooltipLeftPct}%`, top: frame.top + 4 }}
            data-testid="interest-rate-model-tooltip"
          >
            <div className="text-[12px] text-muted-foreground">{t("Utilization Rate")}</div>
            <div className="mt-0.5 font-data text-[14px] font-medium tabular-nums text-foreground">
              {formatPercent(probe.utilizationPct, { dp: 1 })}
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <span className="inline-block size-2 rounded-[2px] bg-[hsl(var(--brand))]" aria-hidden />
              {t("Borrow APY")}
            </div>
            <div className="mt-0.5 font-data text-[14px] font-medium tabular-nums text-foreground">
              {/* The curve is the on-chain APR; the hover quotes it as the APY every other figure on the page shows. */}
              {formatPercent(borrowApyPct(probe.borrowAprPct))}
            </div>
            <div className="mt-2 text-[11px] leading-snug text-muted-foreground">
              {t("Borrow amount to reach {value} Util.").replace(
                "{value}",
                formatPercent(probe.utilizationPct, { dp: 1 }),
              )}
            </div>
            <div className="mt-0.5 font-data text-[13px] font-medium tabular-nums text-foreground">
              {formatCompactUsd(probe.borrowDeltaUsd)}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}
