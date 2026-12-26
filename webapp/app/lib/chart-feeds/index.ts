/**
 * Every hero chart gets the same `ChartFeed` contract that `MarketHeroChart` renders: built from
 * a services/convex series when one exists, otherwise the empty feed (no points, "—").
 */

import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { fixedDigits, formatDate, localizeFigureLabel } from "@/app/lib/format"
import {
  formatChartValue,
  type ChartFeed,
  type ChartPoint,
  type ChartRangeData,
  type ChartRangeOption,
  type ChartValueFormat,
} from "@/app/components/charts"
import { dayLabelTime } from "@/app/components/charts/format"

const TODAY = { month: "short", day: "numeric", year: "numeric" } as const
const LOCAL_TIME = { hour: "numeric", minute: "2-digit" } as const
const LOCAL_MONTH = { month: "short", year: "numeric" } as const
const LOCAL_DAY = { month: "short", day: "numeric" } as const

function todayLabel(): string {
  return formatDate(Date.now(), TODAY)
}

function deltaTone(pct: number): "positive" | "negative" {
  return pct < 0 ? "negative" : "positive"
}

const pointLabels = new Map<string, string>()

export function heroPointLabel(time: number, range: ChartRangeOption, timed = false): string {
  // Full year ("Sep 2026") on 1Y and All, never "Sep 26": a 2-digit year reads as a day-of-month next to the shorter ranges' "Sep 16" labels.
  const kind = range === "1D" && timed ? "time" : range === "1Y" || range === "All" ? "month" : "day"
  const at = kind === "time" || timed ? time : dayLabelTime(time)
  const key = `${getActiveLocale()}:${kind}:${at}`
  const known = pointLabels.get(key)
  if (known !== undefined) return known
  const label = formatDate(at, kind === "time" ? LOCAL_TIME : kind === "month" ? LOCAL_MONTH : LOCAL_DAY)
  if (pointLabels.size > 4000) pointLabels.clear()
  pointLabels.set(key, label)
  return label
}

function formatConvexPointLabel(value: string, range: ChartRangeOption): string {
  const timed = value.includes("T")
  const time = Date.parse(timed ? value : `${value}T00:00:00Z`)
  if (Number.isNaN(time)) return value
  return heroPointLabel(time, range, timed)
}

const DAY_MS = 86_400_000

export function localizeChartFeed(feed: ChartFeed): ChartFeed {
  const english = getActiveLocale().startsWith("en")
  const rangeData = {} as ChartRangeData
  for (const range of Object.keys(feed.rangeData) as ChartRangeOption[]) {
    rangeData[range] = feed.rangeData[range].map((point) =>
      Number.isFinite(point.time) && point.label
        ? { ...point, label: heroPointLabel(point.time, range, point.time % DAY_MS !== 0) }
        : point,
    )
  }
  if (english) return { ...feed, rangeData }
  const metaTime = feed.headlineMeta ? Date.parse(feed.headlineMeta) : Number.NaN
  return {
    ...feed,
    headlineValue: localizeFigureLabel(feed.headlineValue),
    headlineDelta: localizeFigureLabel(feed.headlineDelta),
    ...(feed.headlineMeta && Number.isFinite(metaTime) ? { headlineMeta: formatDate(metaTime, TODAY) } : {}),
    rangeData,
  }
}

const EMPTY_RANGE_DATA: ChartRangeData = { "1D": [], "1W": [], "1M": [], "3M": [], "1Y": [], All: [] }

export function emptyHeroFeed(valueFormat: ChartValueFormat = "usdCompact"): ChartFeed {
  return {
    headlineValue: "—",
    headlineDelta: "",
    deltaTone: "positive",
    rangeData: EMPTY_RANGE_DATA,
    valueFormat,
  }
}

export function getPoolHeroFeed(_poolId: string): ChartFeed {
  return emptyHeroFeed("usdCompact")
}

export function getLendMarketHeroFeed(_marketId: string): ChartFeed {
  return emptyHeroFeed("usdCompact")
}

export function getAssetHeroFeed(_assetId: string): ChartFeed {
  return emptyHeroFeed("price")
}

export function buildHeroFeedFromConvexSeries(
  points: ReadonlyArray<{ t: string; v: number }>,
  valueFormat: ChartValueFormat,
  intradayPoints?: ReadonlyArray<{ t: string; v: number }>,
): ChartFeed | null {
  if (!points || points.length === 0) return null
  const sorted = [...points].sort((a, b) => a.t.localeCompare(b.t))
  const toChartPoints = (slice: ReadonlyArray<{ t: string; v: number }>, range: ChartRangeOption): ChartPoint[] =>
    slice.map((p) => ({
      time: Date.parse(p.t.includes("T") ? p.t : `${p.t}T00:00:00Z`),
      value: p.v,
      label: formatConvexPointLabel(p.t, range),
    }))
  const lastN = (n: number) => sorted.slice(Math.max(0, sorted.length - n))
  const last = sorted[sorted.length - 1]?.v ?? 0
  const first = sorted[0]?.v ?? last
  const rangeData: ChartRangeData = {
    // A day of hourly points, or none: two daily points drawn as "1D" were a straight line from yesterday to today.
    "1D": toChartPoints(intradayPoints ?? [], "1D"),
    "1W": toChartPoints(lastN(7), "1W"),
    "1M": toChartPoints(lastN(30), "1M"),
    "3M": toChartPoints(lastN(90), "3M"),
    "1Y": toChartPoints(lastN(365), "1Y"),
    All: toChartPoints(sorted, "All"),
  }
  const pct = first ? ((last - first) / first) * 100 : 0
  return {
    headlineValue: formatChartValue(valueFormat, last),
    headlineDelta: `${fixedDigits(Math.abs(pct), 2)}%`,
    deltaTone: deltaTone(pct),
    headlineMeta: todayLabel(),
    rangeData,
    valueFormat,
  }
}

type HeroFeeds = { heroFeed?: ChartFeed; heroBorrowedFeed?: ChartFeed; heroUtilizationFeed?: ChartFeed }

export function withFeedTip(feed: ChartFeed, value: number): ChartFeed {
  const rangeData = Object.fromEntries(
    Object.entries(feed.rangeData).map(([range, points]) => [
      range,
      points.length > 0 ? [...points.slice(0, -1), { ...points[points.length - 1]!, value }] : points,
    ]),
  ) as ChartFeed["rangeData"]
  return { ...feed, rangeData, headlineValue: formatChartValue(feed.valueFormat, value) }
}

/** The chart's last sample and the list row are one reading, but the list row comes whole-dollar rounded (services/convex `listRow`): GHO/USDC read $417.81K (417,805) in the list and $417.80K (417,804.96) on its page. */
export function withPledgedTip<T extends HeroFeeds>(feeds: T, tvlUsd: number | undefined): T {
  if (!feeds.heroFeed || tvlUsd == null || !Number.isFinite(tvlUsd) || tvlUsd <= 0) return feeds
  return { ...feeds, heroFeed: withFeedTip(feeds.heroFeed, tvlUsd) }
}

export function localizeHeroFeeds<T extends HeroFeeds>(detail: T): T {
  if (!detail.heroFeed && !detail.heroBorrowedFeed && !detail.heroUtilizationFeed) return detail
  return {
    ...detail,
    ...(detail.heroFeed ? { heroFeed: localizeChartFeed(detail.heroFeed) } : {}),
    ...(detail.heroBorrowedFeed ? { heroBorrowedFeed: localizeChartFeed(detail.heroBorrowedFeed) } : {}),
    ...(detail.heroUtilizationFeed ? { heroUtilizationFeed: localizeChartFeed(detail.heroUtilizationFeed) } : {}),
  }
}

type SeriesPoint = { t: string; v: number }

export function sumConvexSeries(series: ReadonlyArray<ReadonlyArray<SeriesPoint>>): SeriesPoint[] {
  const sorted = series.map((points) => [...points].sort((a, b) => a.t.localeCompare(b.t)))
  const times = [...new Set(sorted.flatMap((points) => points.map((point) => point.t)))].sort((a, b) => a.localeCompare(b))
  const cursor = sorted.map(() => -1)
  return times.map((t) => {
    let v = 0
    sorted.forEach((points, i) => {
      let at = cursor[i] ?? -1
      while (at + 1 < points.length && (points[at + 1]?.t ?? "") <= t) at += 1
      cursor[i] = at
      if (at >= 0) v += points[at]?.v ?? 0
    })
    return { t, v }
  })
}

/** Utilization in percent at each timestamp of two summed series (borrowed over supplied, capped at 100). */
export function utilizationSeries(supplied: ReadonlyArray<SeriesPoint>, borrowed: ReadonlyArray<SeriesPoint>): SeriesPoint[] {
  const debt = new Map(sumConvexSeries([borrowed, supplied.map((p) => ({ t: p.t, v: 0 }))]).map((p) => [p.t, p.v]))
  return sumConvexSeries([supplied, borrowed.map((p) => ({ t: p.t, v: 0 }))]).map(({ t, v }) => ({
    t,
    v: v > 0 ? Math.min(100, ((debt.get(t) ?? 0) / v) * 100) : 0,
  }))
}
