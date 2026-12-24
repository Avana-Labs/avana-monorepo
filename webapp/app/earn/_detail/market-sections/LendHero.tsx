"use client"

import { fixedDigits } from "@/app/lib/format"
import * as React from "react"
import type { LendMarketDetail } from "@/app/lib/lend-detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { formatChartValue, type ChartFeed, type ChartValueFormat } from "@/app/components/charts"
import { buildHeroFeedFromConvexSeries, getLendMarketHeroFeed } from "@/app/lib/chart-feeds"
import { shownSuppliedUsd } from "@/app/lib/lend-system/read-model"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HeroContractLine } from "@/app/components/hero-contract-line"
import { tokenLearnLinks } from "@/app/lib/detail-page/learn-links"
import { MorphPart, useHereMorphKey, useHereMorphTarget } from "@/app/components/morph"
import {
  HERO_SUBTITLE_CLASS,
  HERO_TITLE_CLASS,
  HeroChartCard,
  HeroIdentityFrame,
  HeroLinks,
  HeroSection,
  HeroTokenAvatar,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"

type LendHeroProps = {
  detail: LendMarketDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  hideIdentity?: boolean
}

export function LendHeroIdentity({
  detail,
  leading,
  actions,
  className,
}: {
  detail: LendMarketDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  const heroMorphKey = useHereMorphKey()
  const contract = detail.hero.contract ?? null
  const { visual } = detail.hero
  // The identity row's chips, also handed to this page's next loading shell (T4). UX19 (Josue, 5 Dec): two, the
  // network and the market's address.
  const identity = {
    chainLabel: detail.hero.chain,
    contract,
  }
  useHereMorphTarget({
    title: detail.hero.name,
    subtitle: detail.hero.symbol,
    icons: [{ url: visual.iconUrl, label: visual.symbol, textClass: visual.textClass }],
    identity,
  })

  return (
    <HeroIdentityFrame
      className={className}
      leading={leading}
      icons={
        <MorphPart morphKey={heroMorphKey} part="icon">
          <HeroTokenAvatar
            label={visual.symbol}
            iconUrl={visual.iconUrl}
            shortLabel={visual.shortLabel}
            textClass={visual.textClass}
          />
        </MorphPart>
      }
      titleRow="wide"
      titleMorphKey={heroMorphKey}
      title={<h1 className={HERO_TITLE_CLASS}>{detail.hero.name}</h1>}
      subtitle={<span className={HERO_SUBTITLE_CLASS}>{detail.hero.symbol}</span>}
      contractLine={
        <HeroContractLine {...identity} />
      }
      // C36: CoinGecko, X and Google News on the token.
      links={<LendHeroLinks detail={detail} />}
      actions={actions}
    />
  )
}

/** The token's three links (C36): CoinGecko, X and Google News; the page also puts them on a phone's back row (C40). */
export function LendHeroLinks({ detail }: { detail: LendMarketDetail }) {
  return <HeroLinks links={tokenLearnLinks({ symbol: detail.hero.symbol, name: detail.hero.name })} />
}

export function LendHero(props: LendHeroProps) {
  // Match the Lend index strategy: preserve the server-provided market snapshot
  // through hydration rather than swapping in a second client-built value set.
  return <LendHeroView {...props} />
}

function LendHeroView({ detail, leading, actions, className, hideIdentity = false }: LendHeroProps) {
  const { t } = useTranslation()
  const metricTabs = React.useMemo(() => [t("Deposited"), t("Borrowed"), t("Utilization")], [t])
  const [activeMetricTab, setActiveMetricTab] = React.useState(metricTabs[0])
  React.useEffect(() => {
    setActiveMetricTab(metricTabs[0])
  }, [metricTabs])
  const priceFor = useCanonicalPriceFor()
  // The Deposited headline is the market's supply now, valued as the Earn row and the GHO Savings card value it, not the
  // chart's last sample (Sandbox run 23 Dec, item 23: page $68.06M, row $68.09M). The chart's line stays as sampled.
  const row = detail.row as Partial<LendMarketDetail["row"]> | undefined
  const liveSuppliedUsd =
    row && Number.isFinite(row.totalSupplied) && Number.isFinite(row.assetPriceUsd)
      ? shownSuppliedUsd(
          { totalSupplied: row.totalSupplied!, totalSuppliedUsd: row.totalSuppliedUsd, assetPriceUsd: row.assetPriceUsd! },
          priceFor(detail.hero.symbol) ?? row.assetPriceUsd,
        )
      : // The Sandbox states the market's USD total and no price of its own.
        row && Number.isFinite(row.totalSuppliedUsd)
        ? row.totalSuppliedUsd
        : undefined
  const feed = React.useMemo(() => {
    const sampledFeed = detail.heroFeed ?? getLendMarketHeroFeed(detail.id)
    const suppliedFeed =
      liveSuppliedUsd !== undefined && liveSuppliedUsd > 0 ? withLiveTip(sampledFeed, liveSuppliedUsd) : sampledFeed
    if (activeMetricTab === metricTabs[1]) {
      return buildLendMetricFeed(detail.supplyBorrow.borrowed, "usdCompact", suppliedFeed)
    }
    if (activeMetricTab === metricTabs[2]) {
      return buildLendMetricFeed(detail.supplyBorrow.utilization, "percent", suppliedFeed, {
        headlineValue: `${fixedDigits(detail.supplyBorrow.utilization.aggregate ?? latestValue(detail.supplyBorrow.utilization.points) ?? 0, 2)}%`,
        valueFormat: "percent",
      })
    }
    return suppliedFeed
  }, [
    activeMetricTab,
    detail.heroFeed,
    detail.id,
    liveSuppliedUsd,
    detail.supplyBorrow.borrowed,
    detail.supplyBorrow.utilization,
    metricTabs,
  ])

  return (
    <HeroSection className={className} testId="lend-hero">
      {hideIdentity ? null : <LendHeroIdentity detail={detail} leading={leading} actions={actions} />}

      <HeroChartCard testId="lend-hero-chart-card">
        <MarketHeroChart
          feed={feed}
          defaultRange="1M"
          gradientId={`lendHeroFill-${detail.id}`}
          height={310}
          showMeta={false}
          showEmptyRanges
          hideIntradayRange={activeMetricTab !== metricTabs[0]}
          metricTabs={metricTabs}
          activeMetricTab={activeMetricTab}
          onMetricTabChange={setActiveMetricTab}
          balanceVariant="strong"
          balanceClassName="absolute left-0 top-0 z-10 -translate-y-0.5"
        />
      </HeroChartCard>
    </HeroSection>
  )
}

/**
 * The feed with its newest sample in every range set to the live figure: the headline reads the line's end, so the
 * line ends where the Earn row stands. The older samples stay as recorded.
 */
function withLiveTip(feed: ChartFeed, live: number): ChartFeed {
  const rangeData = Object.fromEntries(
    Object.entries(feed.rangeData).map(([range, points]) => [
      range,
      points.length > 0 ? [...points.slice(0, -1), { ...points[points.length - 1]!, value: live }] : points,
    ]),
  ) as ChartFeed["rangeData"]
  return { ...feed, rangeData, headlineValue: formatChartValue(feed.valueFormat, live) }
}

/**
 * Borrowed and Utilization from the market's daily series, cut into ranges the way every hero feed is
 * (buildHeroFeedFromConvexSeries): 1W is the last 7 days, not the whole history. There is no hourly series for them,
 * so the page hides their 1D (R1#3, 23 Dec 2026: 1D drew the full history).
 */
function buildLendMetricFeed(
  series: LendMarketDetail["supplyBorrow"]["supplied"],
  valueFormat: ChartValueFormat,
  fallback: ChartFeed,
  overrides?: Partial<Pick<ChartFeed, "headlineValue" | "valueFormat">>,
): ChartFeed {
  const built = buildHeroFeedFromConvexSeries(series.points, valueFormat)
  if (!built) return { ...fallback, valueFormat: overrides?.valueFormat ?? valueFormat }
  const latest = series.aggregate ?? series.points[series.points.length - 1]?.v ?? 0
  return {
    ...built,
    headlineValue: overrides?.headlineValue ?? formatChartValue(valueFormat, latest),
    valueFormat: overrides?.valueFormat ?? valueFormat,
  }
}

function latestValue(points: LendMarketDetail["supplyBorrow"]["supplied"]["points"]) {
  return points[points.length - 1]?.v
}
