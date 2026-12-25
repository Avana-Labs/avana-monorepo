import type { ChartPoint } from "@/app/components/charts/types"
import type { ComboSeries } from "./combo-chart-model"

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/**
 * The figures a history line ends on: the Portfolio headline's net value, supplied, borrowed and lowest health factor,
 * and the LPs pledged on Borrow and the Umbrella stake (absent on a point recorded before they were kept).
 */
export type HistoryFigures = {
  netValueUsd: number
  suppliedUsd: number
  borrowedUsd: number
  lowestHealthFactor: number | null
  pledgedUsd?: number
  stakedUsd?: number
}

/** One stored day of a wallet (Convex `wallet.snapshots.list`). */
export type SnapshotRow = HistoryFigures & { day: number }

/**
 * Figures the history keeps a point by point record of but the chart does not draw: the hero's summary reads Pledged
 * and Staked from them at a hovered time. A history recorded before they were kept has none.
 */
export type HistoryExtras = { pledged?: ChartPoint[]; staked?: ChartPoint[] }

/** The Portfolio history: the chart's drawn lines, and the extra figures the chart ignores. */
export type PortfolioSeries = ComboSeries & HistoryExtras

export const EMPTY_HISTORY: PortfolioSeries = { netValue: [], supplied: [], borrowed: [], healthFactor: [] }

export function utcDayStart(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS
}

/**
 * Chain mode: the wallet's stored points as chart lines, everything before now (the hero ends every line on the live
 * figure). Points come a day apart before the last week and after every change and hourly within it, so 1D moves the
 * same day (#27). Borrowed prefers the accounts' own daily debt, which reaches back before the first snapshot, with
 * today's points after it. A point without debt has no health factor. Pledged and staked come from the points that
 * kept them (older rows did not), for the hero's summary only.
 */
export function snapshotHistory(
  rows: readonly SnapshotRow[],
  borrowed: readonly ChartPoint[],
  nowMs: number,
  label: (time: number) => string,
): PortfolioSeries {
  const past = rows.filter((row) => row.day < nowMs).sort((a, b) => a.day - b.day)
  const line = (from: readonly SnapshotRow[], pick: (row: SnapshotRow) => number | null | undefined): ChartPoint[] =>
    from.flatMap((row) => {
      const value = pick(row)
      return value == null || !Number.isFinite(value) ? [] : [{ time: row.day, value, label: label(row.day) }]
    })
  const lastDebtDay = borrowed.reduce((latest, point) => Math.max(latest, point.time), -Infinity)
  return {
    netValue: line(past, (row) => row.netValueUsd),
    supplied: line(past, (row) => row.suppliedUsd),
    borrowed:
      borrowed.length > 0
        ? [...borrowed, ...line(past.filter((row) => row.day > lastDebtDay), (row) => row.borrowedUsd)]
        : line(past, (row) => row.borrowedUsd),
    healthFactor: line(past, (row) => row.lowestHealthFactor),
    pledged: line(past, (row) => row.pledgedUsd),
    staked: line(past, (row) => row.stakedUsd),
  }
}

/** A recorded point of the figures: a Sandbox session's own moves after its seeded history (#27). */
export type FigurePoint = { at: number; figures: HistoryFigures }

/** Points closer together than this are one point on the chart: several actions in a row drew a scribble at its edge. */
export const DRAWN_POINT_MS = 5 * 60 * 1000

/** The latest point of each `DRAWN_POINT_MS` bucket, in order. */
export function drawnPoints(points: readonly FigurePoint[]): FigurePoint[] {
  const latest = new Map<number, FigurePoint>()
  for (const point of [...points].sort((a, b) => a.at - b.at)) latest.set(Math.floor(point.at / DRAWN_POINT_MS), point)
  return [...latest.values()]
}

/** Appends recorded points to a history, each after the line's last point. */
export function withPoints(history: PortfolioSeries, points: readonly FigurePoint[], label: (time: number) => string): PortfolioSeries {
  const add = (line: readonly ChartPoint[], pick: (f: HistoryFigures) => number | null | undefined): ChartPoint[] => {
    const last = line.reduce((latest, point) => Math.max(latest, point.time), -Infinity)
    const more = points.flatMap(({ at, figures }) => {
      const value = pick(figures)
      return at > last && value != null && Number.isFinite(value) ? [{ time: at, value, label: label(at) }] : []
    })
    return more.length > 0 ? [...line, ...more] : [...line]
  }
  return {
    netValue: add(history.netValue, (f) => f.netValueUsd),
    supplied: add(history.supplied, (f) => f.suppliedUsd),
    borrowed: add(history.borrowed, (f) => f.borrowedUsd),
    healthFactor: add(history.healthFactor, (f) => f.lowestHealthFactor),
    pledged: add(history.pledged ?? [], (f) => f.pledgedUsd),
    staked: add(history.staked ?? [], (f) => f.stakedUsd),
  }
}

/**
 * Whether two figures differ enough to be a new point (a transaction moved them), not price noise. A pledge or a stake
 * counts: it moves an LP or a token into Borrow or Umbrella and can leave the net value where it was.
 */
export function figuresMoved(a: HistoryFigures, b: HistoryFigures): boolean {
  const moved = (x: number, y: number) => Math.abs(x - y) > Math.max(0.01, Math.abs(y) * 0.0005)
  const extraMoved = (x: number | undefined, y: number | undefined) =>
    x !== undefined && (y === undefined || moved(x, y))
  return (
    moved(a.netValueUsd, b.netValueUsd) ||
    moved(a.suppliedUsd, b.suppliedUsd) ||
    moved(a.borrowedUsd, b.borrowedUsd) ||
    extraMoved(a.pledgedUsd, b.pledgedUsd) ||
    extraMoved(a.stakedUsd, b.stakedUsd)
  )
}

/** A point at least this often while the page is open. */
export const POINT_EVERY_MS = HOUR_MS

// ─── Sandbox: a seeded year that ends on the wallet's figures ───

/** How far back the seeded Sandbox history reaches, and the last days it draws hour by hour (the 1D and 1W ranges). */
export const SEEDED_DAYS = 365
export const SEEDED_HOURLY_DAYS = 7

/**
 * The seeded history's times: one point a UTC day, then one an hour over the last week, ending on the last full hour
 * before the anchor's (the hero's live point, taken at the page's first render, always comes after it).
 */
export function seededTimeline(anchorAt: number): number[] {
  const lastHour = Math.floor(anchorAt / HOUR_MS) * HOUR_MS - HOUR_MS
  const hourlyFrom = lastHour - SEEDED_HOURLY_DAYS * DAY_MS
  const times: number[] = []
  for (let day = utcDayStart(lastHour - SEEDED_DAYS * DAY_MS); day < hourlyFrom; day += DAY_MS) times.push(day)
  for (let hour = hourlyFrom; hour <= lastHour; hour += HOUR_MS) times.push(hour)
  return times
}

/** mulberry32 seeded from a string: the same wallet draws the same history on every load. */
function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = h >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function gaussian(random: () => number): number {
  const u = Math.max(random(), 1e-12)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random())
}

/**
 * A value's ratio to its anchor at each time, walked back from 1 at the anchor: each step back undoes a day's growth
 * (`drift`) and a random move (`vol`, scaled by the step's length), so a line rises toward today on average.
 */
function walkBack(times: readonly number[], random: () => number, drift: number, vol: number): number[] {
  const ratios = new Array<number>(times.length)
  ratios[times.length - 1] = 1
  for (let i = times.length - 1; i > 0; i--) {
    const days = (times[i]! - times[i - 1]!) / DAY_MS
    ratios[i - 1] = ratios[i]! / Math.exp(drift * days + vol * Math.sqrt(days) * gaussian(random))
  }
  return ratios
}

/** The seeded health factor never drops under this (or under the anchor's own, when that is lower). */
const SEEDED_HEALTH_FLOOR = 1.05

/**
 * Sandbox's Portfolio history: a year of points that ends on the wallet's figures when the session first read them
 * (`anchor`), drawn from a seeded walk per line so every range is full and the same wallet draws the same past. Supplied
 * and borrowed walk on their own; net value moves with them plus the rest of the wallet (its tokens and collateral);
 * the health factor follows collateral against debt. Pledged and staked (when the anchor has them) walk on their own
 * too, and are part of the net value: the rest of the wallet is what is left. A zero figure stays a flat zero line; no
 * debt, no health factor.
 */
export function seededSandboxHistory(
  anchor: { at: number; figures: HistoryFigures },
  seed: string,
  label: (time: number) => string,
): PortfolioSeries {
  const times = seededTimeline(anchor.at)
  const random = seededRandom(seed)
  const { netValueUsd, suppliedUsd, borrowedUsd, lowestHealthFactor, pledgedUsd, stakedUsd } = anchor.figures
  const supplied = walkBack(times, random, 0.0006, 0.008)
  const borrowed = walkBack(times, random, 0.0008, 0.01)
  const rest = walkBack(times, random, 0.0005, 0.014)
  const collateral = walkBack(times, random, 0.0005, 0.016)
  // Drawn after the four lines above, so their walks are the same with or without these.
  const pledged = walkBack(times, random, 0.0007, 0.012)
  const staked = walkBack(times, random, 0.0004, 0.006)
  const pledgedNow = pledgedUsd != null && Number.isFinite(pledgedUsd) ? pledgedUsd : null
  const stakedNow = stakedUsd != null && Number.isFinite(stakedUsd) ? stakedUsd : null
  const restUsd = netValueUsd - suppliedUsd + borrowedUsd - (pledgedNow ?? 0) - (stakedNow ?? 0)
  // One label a time, shared by the six lines: each is a date formatted, and a year of them six times over was the
  // slowest part of the page's first frame.
  const labels = times.map(label)
  const point = (index: number, value: number): ChartPoint => ({ time: times[index]!, value, label: labels[index]! })
  const healthFloor = lowestHealthFactor == null ? 0 : Math.min(SEEDED_HEALTH_FLOOR, lowestHealthFactor)
  const held = (i: number) => (pledgedNow ?? 0) * pledged[i]! + (stakedNow ?? 0) * staked[i]!
  return {
    netValue: times.map((_, i) =>
      point(i, restUsd * rest[i]! + held(i) + suppliedUsd * supplied[i]! - borrowedUsd * borrowed[i]!),
    ),
    supplied: times.map((_, i) => point(i, suppliedUsd * supplied[i]!)),
    borrowed: times.map((_, i) => point(i, borrowedUsd * borrowed[i]!)),
    healthFactor:
      lowestHealthFactor == null || !Number.isFinite(lowestHealthFactor)
        ? []
        : times.map((_, i) => point(i, Math.max(healthFloor, (lowestHealthFactor * collateral[i]!) / borrowed[i]!))),
    ...(pledgedNow != null ? { pledged: times.map((_, i) => point(i, pledgedNow * pledged[i]!)) } : {}),
    ...(stakedNow != null ? { staked: times.map((_, i) => point(i, stakedNow * staked[i]!)) } : {}),
  }
}
