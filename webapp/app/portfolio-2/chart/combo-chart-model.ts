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

/** The points inside the range ending at `nowMs` (`pointsSince` its start). */
export function pointsInRange(points: readonly ChartPoint[], range: ChartRangeOption, nowMs: number): ChartPoint[] {
  const span = RANGE_SPAN_MS[range]
  return pointsSince(points, span == null ? Number.NEGATIVE_INFINITY : nowMs - span)
}

/**
 * The points from `start` on. The last point before it is kept and moved to it, so the line starts at the left edge
 * with the value it held then.
 */
export function pointsSince(points: readonly ChartPoint[], start: number): ChartPoint[] {
  const sorted = [...points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.time - b.time)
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

/** A new wallet's first day under this share of today's value is its gas, before the funds it opened with. */
const FUNDED_SHARE = 0.05

/**
 * The net value's points from the wallet's first real one on (S7-16): the empty wallet before it was funded, and its
 * gas alone on its first day, are not a value it moved from, so the day's change can never read as the whole balance.
 * A small balance held for longer than a day is history and stays.
 */
export function fundedPoints(points: readonly ChartPoint[], today: number | null): ChartPoint[] {
  const sorted = [...points].filter((point) => Number.isFinite(point.value)).sort((a, b) => a.time - b.time)
  const held = sorted.slice(sorted.findIndex((point) => point.value > 0))
  if (!held.some((point) => point.value > 0)) return []
  const floor = (today ?? 0) * FUNDED_SHARE
  if (held[0]!.value >= floor) return held
  const funded = held.findIndex((point) => point.value >= floor)
  if (funded === -1) return (sorted.at(-1)?.time ?? 0) - held[0]!.time < DAY_MS ? [] : held
  return held[funded]!.time - held[0]!.time < DAY_MS ? held.slice(funded) : held
}

/**
 * Where the chart's lines start (S7-119): the range's start, or the main line's first real point when that is later,
 * so a wallet of a few hours fills the chart with those hours instead of a climb from nothing squeezed at the right.
 */
export function chartStart(
  range: ChartRangeOption,
  nowMs: number,
  main: readonly ChartPoint[],
  others: readonly (readonly ChartPoint[])[] = [],
): number {
  const start = rangeStart(range, nowMs, main.length > 0 ? [main] : others)
  const lines = main.length > 0 ? [main] : others.filter((points) => points.length > 0)
  if (lines.length === 0) return start
  const first = Math.min(...lines.map((points) => pointsSince(points, start)[0]?.time ?? start))
  return first < nowMs ? Math.max(start, first) : start
}

/**
 * One line of the chart from `start`: its recorded points, ending on today's live value. A line with nothing recorded
 * yet (a new wallet on a chain, before its first snapshot) is drawn flat at today's value, so the chart always draws;
 * without a live value either (no debt, no health factor), no line. A history that starts later than `start` begins at
 * its first point: nothing is drawn before it.
 */
export function rangeLine(
  history: readonly ChartPoint[],
  today: number | null,
  start: number,
  nowMs: number,
  label: (time: number) => string,
): ChartPoint[] {
  const live = today != null && Number.isFinite(today) ? [{ time: nowMs, value: today, label: label(nowMs) }] : []
  const recorded = pointsSince(history, start)
  const [first, second] = recorded
  // A point recorded just after the range opens takes its start: drawn beside it, the two made a small upright tick.
  if (first && second && first.time <= start && second.time - start < (nowMs - start) / 100) {
    return [{ ...second, time: start }, ...recorded.slice(2), ...live]
  }
  if (recorded.length > 0) return [...recorded, ...live]
  return live.length > 0 ? [{ time: start, value: live[0]!.value, label: label(start) }, ...live] : []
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

/**
 * The value on a straight polyline (`linePath`) at a time: interpolated between the two points around it, so a
 * crosshair dot sits on the drawn line. `valueAt` holds the previous point's value, right for step lines only; on the
 * net value line the dot left the line and jumped at each point (Josue, 21 Dec: "shaky, not following").
 */
export function valueOnLine(points: readonly ChartPoint[], time: number): number | null {
  if (points.length === 0) return null
  if (time <= points[0]!.time) return points[0]!.value
  for (let i = 1; i < points.length; i += 1) {
    const next = points[i]!
    if (time <= next.time) {
      const prev = points[i - 1]!
      const span = next.time - prev.time
      return span > 0 ? prev.value + ((time - prev.time) / span) * (next.value - prev.value) : next.value
    }
  }
  return points.at(-1)!.value
}
