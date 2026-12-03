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

/**
 * The points inside the range ending at `nowMs`. The last point before the range is kept and moved to the range's
 * start, so the line starts at the left edge with the value it held then, and the x axis stays the range's own.
 */
export function pointsInRange(points: readonly ChartPoint[], range: ChartRangeOption, nowMs: number): ChartPoint[] {
  const span = RANGE_SPAN_MS[range]
  const sorted = [...points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.time - b.time)
  if (span == null) return sorted
  const start = nowMs - span
  const firstInside = sorted.findIndex((point) => point.time >= start)
  const kept = firstInside === -1 ? sorted.slice(-1) : sorted.slice(Math.max(0, firstInside - 1))
  return kept.map((point, index) => (index === 0 && point.time < start ? { ...point, time: start } : point))
}

/**
 * Where the shown range starts: its span back from `nowMs`; for All, the earliest recorded point of any line (a month
 * back when no line has one yet), so every line shares one x axis.
 */
export function rangeStart(range: ChartRangeOption, nowMs: number, histories: readonly (readonly ChartPoint[])[]): number {
  const span = RANGE_SPAN_MS[range]
  if (span != null) return nowMs - span
  let earliest = Number.POSITIVE_INFINITY
  for (const points of histories) {
    for (const point of points) if (Number.isFinite(point.value) && point.time < earliest) earliest = point.time
  }
  return earliest < nowMs ? earliest : nowMs - RANGE_SPAN_MS["1M"]!
}

/**
 * One line of the chart over the shown range: its recorded points in the range, ending on today's live value. A line
 * with nothing recorded yet (a new wallet on a chain, before its first daily snapshot) is drawn flat at today's value
 * from the range's start, so the chart always draws; without a live value either (no debt, no health factor), no line.
 */
export function rangeLine(
  history: readonly ChartPoint[],
  today: number | null,
  range: ChartRangeOption,
  start: number,
  nowMs: number,
  label: (time: number) => string,
): ChartPoint[] {
  const live = today != null && Number.isFinite(today) ? [{ time: nowMs, value: today, label: label(nowMs) }] : []
  const recorded = pointsInRange(history, range, nowMs)
  if (recorded.length > 0) return [...recorded, ...live]
  return live.length > 0 ? [{ time: start, value: live[0]!.value, label: label(start) }, ...live] : []
}

/** Today's move of the net value, in USD and percent of the value it is measured from (null from zero or less). */
export type NetValueChange = { amountUsd: number; pct: number | null }

/**
 * Today's change of the net value: the live value against the net value history's last point at least a day old.
 * Null when the history has no point that old (a new wallet, or a chain whose first snapshot is today's).
 */
export function todayNetValueChange(history: readonly ChartPoint[], netValueUsd: number, nowMs: number): NetValueChange | null {
  if (!Number.isFinite(netValueUsd)) return null
  const cutoff = nowMs - DAY_MS
  let base: ChartPoint | null = null
  for (const point of history) {
    if (point.time <= cutoff && Number.isFinite(point.value) && (base === null || point.time >= base.time)) base = point
  }
  if (base === null) return null
  const amountUsd = netValueUsd - base.value
  return { amountUsd, pct: base.value > 0 ? (amountUsd / base.value) * 100 : null }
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
