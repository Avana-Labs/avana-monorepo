/**
 * A hero `ChartFeed` as it travels from a server page to its client components.
 *
 * A feed built from a daily series holds the same days six times, once per range, each point with its label: on a
 * market with a year of history, three feeds were 177 KB of a 425 KB page (Borrow market page, Sandbox, 22 Dec 2026).
 * The ranges are slices of the one daily series and a label is a function of a point's time, so the page sends the
 * series once, as numbers, and the client builds the ranges back (`expandHeroFeed`) before anything reads them.
 */

import type { ChartFeed, ChartPoint, ChartRangeData, ChartRangeOption } from "@/app/components/charts"
import { heroPointLabel } from "./index"

/** A series as two number lists: times in `unit` milliseconds, the first absolute and each next one a step. */
type PackedSeries = { unit: number; times: number[]; values: number[] }

export type CompactChartFeed = Omit<ChartFeed, "rangeData"> & {
  compact: 1
  /** The whole daily series, oldest first: every range but 1D is its tail. */
  all: PackedSeries
  /** The 1D range's points. */
  day: PackedSeries
  /** The 1D points come from an intraday series, so they read as times of day. */
  dayTimed?: 1
}

/** A feed as a server page hands it to a client component: compact when its ranges can be built back exactly. */
export type WireChartFeed = ChartFeed | CompactChartFeed

/** How many of the newest daily points each range shows (`buildHeroFeedFromConvexSeries`). */
const RANGE_TAIL: Record<Exclude<ChartRangeOption, "1D" | "All">, number> = { "1W": 7, "1M": 30, "3M": 90, "1Y": 365 }

const TIME_UNITS = [86_400_000, 3_600_000, 60_000, 1_000, 1]

/**
 * Ten significant digits: far finer than any figure the page shows ("$996.22K", "35.27%"), and it drops the float
 * noise that made a value up to 17 characters long.
 */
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

/** A packed series' times in epoch milliseconds. */
function unpackTimes(series: PackedSeries): number[] {
  let time = 0
  return series.times.map((step) => (time += step * series.unit))
}

/** The points from index `from` on, labelled for `range`. */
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

/** The feed a compact feed stands for; a whole feed comes back as it is. */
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

/**
 * The compact form of a feed, or the feed itself when its ranges are not slices of its daily series with the hero
 * labels (a feed built some other way): the client then gets exactly what it got before.
 */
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

/** A detail page's hero feeds (supplied, borrowed, utilization) in their wire form. */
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
