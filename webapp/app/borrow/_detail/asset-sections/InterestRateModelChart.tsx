"use client"

import * as React from "react"
import type { InterestRateCurve, InterestRateModelProbe } from "@/app/lib/borrow-detail/interest-rate-curve"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { formatCompactUsd } from "@/app/lib/borrow-market-rows"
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

/**
 * The plot's frame inside a chart of `width` × `height` pixels: room on the left for the APR ticks ("100%"), two label
 * rows above the plot ("Optimal", then "Current 0.00%") and the utilization ticks below, so no label overlaps another.
 */
function plotFrame(width: number, height: number) {
  return { left: 48, right: Math.max(96, width - 20), top: 46, bottom: Math.max(96, height - 28) }
}

type PlotFrame = ReturnType<typeof plotFrame>

function plotX(utilization: number, frame: PlotFrame) {
  return frame.left + (utilization / 100) * (frame.right - frame.left)
}

function plotY(apr: number, maxApr: number, frame: PlotFrame) {
  return frame.bottom - (apr / Math.max(maxApr, 1e-9)) * (frame.bottom - frame.top)
}

/** A marker label's anchor: centred on its line, or pinned to the line's side where centring would leave the chart. */
function labelAnchor(x: number, text: string, width: number): "start" | "middle" | "end" {
  const half = (text.length * LABEL_CHAR_PX) / 2
  if (x - half < 4) return "start"
  if (x + half > width - 4) return "end"
  return "middle"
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

export function InterestRateModelChart({ curve, currentUtilization, probe, onProbeUtilization, className }: Props) {
  const { t } = useTranslation()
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
  const frame = React.useMemo(() => plotFrame(size.width, size.height), [size.height, size.width])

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

  const currentX = plotX(curve.currentUtilization, frame)
  const currentY = plotY(aprAlongCurve(curve, curve.currentUtilization), curve.maxApr, frame)
  const optimalX = plotX(curve.optimalUtilization, frame)
  const optimalLabel = t("Optimal")
  const currentLabel = t("Current {value}%").replace(
    "{value}",
    formatPercent(currentUtilization, { dp: 2 }).replace("%", ""),
  )

  const hoverUtil = probe?.utilizationPct ?? null
  const hoverX = hoverUtil == null ? null : plotX(hoverUtil, frame)
  const hoverY = hoverUtil == null || probe == null ? null : plotY(probe.borrowAprPct, curve.maxApr, frame)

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
      className={cn("relative min-w-0 rounded-radius-md bg-muted/30 dark:bg-white/[0.03]", className)}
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
          className="pointer-events-none absolute inset-0 h-full w-full select-none"
          role="img"
          aria-label={t("Borrow APR versus utilization")}
        >
          {curve.yTicks.map((tick) => {
            const y = plotY(tick, curve.maxApr, frame)
            return (
              <g key={`y-${tick}`}>
                <line
                  x1={frame.left}
                  x2={frame.right}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={0.12}
                  strokeDasharray="1 5"
                  className="text-foreground"
                />
                <text
                  x={frame.left - 10}
                  y={y}
                  textAnchor="end"
                  dominantBaseline="middle"
                  fontSize={LABEL_PX}
                  className="fill-muted-foreground"
                >
                  {tick}%
                </text>
              </g>
            )
          })}

          {X_TICKS.map((tick) => (
            <text
              key={`x-${tick}`}
              x={plotX(tick, frame)}
              y={size.height - 8}
              textAnchor={tick === 100 ? "end" : tick === 0 ? "start" : "middle"}
              fontSize={LABEL_PX}
              className="fill-muted-foreground"
            >
              {tick}%
            </text>
          ))}

          <path
            d={pathD}
            fill="none"
            className="text-[hsl(var(--brand))]"
            stroke="currentColor"
            strokeWidth={3.5}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          <line
            x1={optimalX}
            x2={optimalX}
            y1={frame.top - 10}
            y2={frame.bottom}
            stroke="rgba(1, 170, 207, 0.55)"
            strokeWidth={1.5}
            strokeDasharray="5 5"
          />
          <line
            x1={currentX}
            x2={currentX}
            y1={frame.top - 10}
            y2={frame.bottom}
            stroke="rgba(1, 170, 207, 0.95)"
            strokeWidth={1.5}
            strokeDasharray="5 5"
          />
          <circle cx={currentX} cy={currentY} r={4.5} className="fill-[hsl(var(--brand))]" />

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

          {/* Two label rows above the plot: "Optimal" on the first, "Current" on the second, so they never overlap
              each other or the top APR tick. */}
          <text
            x={optimalX}
            y={LABEL_PX + 2}
            textAnchor={labelAnchor(optimalX, optimalLabel, size.width)}
            fontSize={LABEL_PX}
            className="fill-muted-foreground font-medium"
          >
            {optimalLabel}
          </text>
          <text
            x={currentX}
            y={LABEL_PX * 2 + 6}
            textAnchor={labelAnchor(currentX, currentLabel, size.width)}
            fontSize={LABEL_PX}
            className="fill-muted-foreground font-medium"
          >
            {currentLabel}
          </text>
        </svg>

        {probe && hoverX != null ? (
          <div
            className="pointer-events-none absolute top-3 z-10 min-w-[168px] -translate-x-1/2 rounded-radius-md border border-border bg-background/95 px-3 py-2.5 shadow-sm backdrop-blur-sm dark:border-white/10 dark:bg-background/90"
            style={{ left: `${tooltipLeftPct}%` }}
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
              {formatPercent(probe.borrowAprPct)}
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
