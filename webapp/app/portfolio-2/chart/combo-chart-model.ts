import type { ChartPoint, ChartRangeOption } from "@/app/components/charts/types"

/** The lines of the Portfolio chart. Net value is the main line; the others can be shown or hidden. */
export type ComboLineId = "netValue" | "supplied" | "borrowed" | "healthFactor"

export type ComboSeries = Record<ComboLineId, ChartPoint[]>

const DAY_MS = 86_400_000

const RANGE_SPAN_MS: Record<ChartRangeOption, number | null> = {
  "1D": DAY_MS,
  "1W": 7 * DAY_MS,
  "1M": 30 * DAY_MS,
  "3M": 90 * DAY_MS,
  "1Y": 365 * DAY_MS,
  All: null,
}

/** The points inside the range ending at `nowMs`, keeping the last point before it so the line starts at the edge. */
export function pointsInRange(points: readonly ChartPoint[], range: ChartRangeOption, nowMs: number): ChartPoint[] {
  const span = RANGE_SPAN_MS[range]
  const sorted = [...points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.time - b.time)
  if (span == null) return sorted
  const start = nowMs - span
  const firstInside = sorted.findIndex((point) => point.time >= start)
  if (firstInside === -1) return sorted.slice(-1)
  return sorted.slice(Math.max(0, firstInside - 1))
}

/** The time span every shown line shares, so the band lines and the main line sit on one x axis. */
export function sharedTimeDomain(series: readonly (readonly ChartPoint[])[]): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  for (const points of series) {
    for (const point of points) {
      if (point.time < min) min = point.time
      if (point.time > max) max = point.time
    }
  }
  return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null
}

export type PlotBox = { left: number; top: number; width: number; height: number }

/** Value → y inside a box, for a [min, max] domain. A flat domain centres the line. */
export function scaleY(value: number, min: number, max: number, box: PlotBox): number {
  if (!(max > min)) return box.top + box.height / 2
  return box.top + (1 - (value - min) / (max - min)) * box.height
}

export function scaleX(time: number, domain: { min: number; max: number }, box: PlotBox): number {
  const span = domain.max - domain.min
  if (!(span > 0)) return box.left + box.width
  return box.left + ((time - domain.min) / span) * box.width
}

/**
 * A step path (balances change at events, they do not drift): horizontal to each new point's time, then vertical to
 * its value. Extends to the box's right edge so a balance held until now reads as held.
 */
export function stepPath(
  points: readonly ChartPoint[],
  domain: { min: number; max: number },
  yDomain: { min: number; max: number },
  box: PlotBox,
): string {
  if (points.length === 0) return ""
  let path = ""
  let lastY = 0
  points.forEach((point, index) => {
    const x = scaleX(point.time, domain, box)
    const y = scaleY(point.value, yDomain.min, yDomain.max, box)
    path += index === 0 ? `M ${x} ${y}` : ` H ${x} V ${y}`
    lastY = y
  })
  return `${path} H ${box.left + box.width} V ${lastY}`
}

/** A straight polyline through the points; used for the dashed health factor line. */
export function linePath(
  points: readonly ChartPoint[],
  domain: { min: number; max: number },
  yDomain: { min: number; max: number },
  box: PlotBox,
): string {
  return points
    .map((point, index) => {
      const x = scaleX(point.time, domain, box)
      const y = scaleY(point.value, yDomain.min, yDomain.max, box)
      return `${index === 0 ? "M" : "L"} ${x} ${y}`
    })
    .join(" ")
}

/** One $ scale for the Supplied and Borrowed band: from 0 to the larger of the two, so they compare directly. */
export function sharedUsdDomain(...series: readonly (readonly ChartPoint[])[]): { min: number; max: number } {
  let max = 0
  for (const points of series) for (const point of points) if (point.value > max) max = point.value
  return { min: 0, max: max > 0 ? max * 1.08 : 1 }
}

/** The health factor's y domain: always shows 1.0 (liquidation) and caps a debt-free ∞ so the line stays readable. */
export const HEALTH_FACTOR_CHART_CAP = 5
export function healthFactorDomain(points: readonly ChartPoint[]): { min: number; max: number } {
  const values = points.map((point) => Math.min(point.value, HEALTH_FACTOR_CHART_CAP))
  const max = Math.max(1.5, ...values)
  return { min: 1, max: max + (max - 1) * 0.15 }
}

/** The point at or just before `time`: the value a step line shows there. */
export function valueAt(points: readonly ChartPoint[], time: number): number | null {
  let found: number | null = null
  for (const point of points) {
    if (point.time <= time) found = point.value
    else break
  }
  return found ?? points[0]?.value ?? null
}

/** Which lines have enough history to draw (at least one point). */
export function availableLines(series: ComboSeries): ComboLineId[] {
  return (Object.keys(series) as ComboLineId[]).filter((id) => series[id].length > 0)
}
