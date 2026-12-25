import type { ChartFeed, ChartPoint, ChartRangeData, ChartRangeOption } from "@/app/components/charts"
import { heroPointLabel } from "./index"

/** A series as two number lists: times in `unit` milliseconds, the first absolute and each next one a step. */
type PackedSeries = { unit: number; times: number[]; values: number[] }

export type CompactChartFeed = Omit<ChartFeed, "rangeData"> & {
  compact: 1
  all: PackedSeries
  day: PackedSeries
  dayTimed?: 1
}

export type WireChartFeed = ChartFeed | CompactChartFeed

const RANGE_TAIL: Record<Exclude<ChartRangeOption, "1D" | "All">, number> = { "1W": 7, "1M": 30, "3M": 90, "1Y": 365 }

const TIME_UNITS = [86_400_000, 3_600_000, 60_000, 1_000, 1]

function wireValue(value: number): number {
  return Number.isFinite(value) ? Number(value.toPrecision(10)) : value
}

function pack(points: readonly ChartPoint[]): PackedSeries | null {
  if (!points.every((point) => Number.isSafeInteger(point.time) && Number.isFinite(point.value))) return null
  const unit = TIME_UNITS.find((candidate) => points.every((point) => point.time % candidate === 0)) ?? 1
  return {
    unit,
    times: points.map((point, index) => (point.time - (index > 0 ? points[index - 1].time : 0)) / unit),
    values: points.map((point) => wireValue(point.value)),
  }
}

function unpackTimes(series: PackedSeries): number[] {
  let time = 0
  return series.times.map((step) => (time += step * series.unit))
}

function labelled(
  times: readonly number[],
  values: readonly number[],
  from: number,
  range: ChartRangeOption,
  timed = false,
): ChartPoint[] {
  const points: ChartPoint[] = []
  for (let index = Math.max(0, from); index < times.length; index += 1) {
    const time = times[index]
    points.push({ time, value: values[index] ?? 0, label: heroPointLabel(time, range, timed) })
  }
  return points
}

export function isCompactChartFeed(feed: WireChartFeed): feed is CompactChartFeed {
  return "compact" in feed
}

export function expandHeroFeed(feed: WireChartFeed): ChartFeed {
  if (!isCompactChartFeed(feed)) return feed
  const times = unpackTimes(feed.all)
  const tail = (range: keyof typeof RANGE_TAIL) =>
    labelled(times, feed.all.values, times.length - RANGE_TAIL[range], range)
  const rangeData: ChartRangeData = {
    "1D": labelled(unpackTimes(feed.day), feed.day.values, 0, "1D", feed.dayTimed === 1),
    "1W": tail("1W"),
    "1M": tail("1M"),
    "3M": tail("3M"),
    "1Y": tail("1Y"),
    All: labelled(times, feed.all.values, 0, "All"),
  }
  return {
    headlineValue: feed.headlineValue,
    headlineDelta: feed.headlineDelta,
    deltaTone: feed.deltaTone,
    ...(feed.headlineMeta === undefined ? {} : { headlineMeta: feed.headlineMeta }),
    rangeData,
    valueFormat: feed.valueFormat,
  }
}

function samePoints(built: readonly ChartPoint[], original: readonly ChartPoint[]): boolean {
  return (
    built.length === original.length &&
    built.every((point, index) => {
      const source = original[index]
      return point.time === source.time && point.label === source.label && point.value === wireValue(source.value)
    })
  )
}

export function compactHeroFeed(feed: ChartFeed): WireChartFeed {
  const { rangeData, ...rest } = feed
  const all = pack(rangeData.All)
  const day = pack(rangeData["1D"])
  if (!all || !day) return feed
  const dayTimed = rangeData["1D"].some((point) => point.label !== heroPointLabel(point.time, "1D"))
  const compact: CompactChartFeed = { ...rest, compact: 1, all, day, ...(dayTimed ? { dayTimed: 1 as const } : {}) }
  const built = expandHeroFeed(compact).rangeData
  const exact = (Object.keys(rangeData) as ChartRangeOption[]).every((range) => samePoints(built[range], rangeData[range]))
  return exact ? compact : feed
}

type HeroFeedKey = "heroFeed" | "heroBorrowedFeed" | "heroUtilizationFeed"

export type WireHeroFeeds = Partial<Record<HeroFeedKey, WireChartFeed>>

const HERO_FEED_KEYS: readonly HeroFeedKey[] = ["heroFeed", "heroBorrowedFeed", "heroUtilizationFeed"]

function mapHeroFeeds<From, To>(feeds: Partial<Record<HeroFeedKey, From>>, map: (feed: From) => To) {
  const mapped: Partial<Record<HeroFeedKey, To>> = {}
  for (const key of HERO_FEED_KEYS) {
    const feed = feeds[key]
    if (feed) mapped[key] = map(feed)
  }
  return mapped
}

export function compactHeroFeeds(feeds: Partial<Record<HeroFeedKey, ChartFeed>>): WireHeroFeeds {
  return mapHeroFeeds(feeds, compactHeroFeed)
}

export function expandHeroFeeds(feeds: WireHeroFeeds): Partial<Record<HeroFeedKey, ChartFeed>> {
  return mapHeroFeeds(feeds, expandHeroFeed)
}
