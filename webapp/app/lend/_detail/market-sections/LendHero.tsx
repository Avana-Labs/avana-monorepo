"use client"

import * as React from "react"
import type { LendMarketDetail } from "@/app/lib/lend-detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import {
  formatChartPointLabel,
  formatChartValue,
  type ChartFeed,
  type ChartRangeData,
  type ChartValueFormat,
} from "@/app/components/charts"
import { getLendMarketHeroFeed } from "@/app/lib/chart-feeds"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HeroContractLine, heroVenueLabel } from "@/app/components/hero-contract-line"
import { isSafeHeroLink } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import { openExternal } from "@/app/lib/safe-links"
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
  const { t } = useTranslation()
  const heroMorphKey = useHereMorphKey()
  const contract = detail.hero.contract ?? null
  const websiteHref = isSafeHeroLink(detail.hero.explorerUrl)
    ? detail.hero.explorerUrl
    : `https://www.google.com/search?q=${encodeURIComponent(detail.hero.name)}`
  const { visual } = detail.hero
  // The identity row's chips, also handed to this page's next loading shell (T4).
  const identity = {
    venueLabel: heroVenueLabel(detail.row?.hubLabel, detail.hero.venue),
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
      title={
        <MorphPart morphKey={heroMorphKey} part="title">
          <h1 className={HERO_TITLE_CLASS}>{detail.hero.name}</h1>
        </MorphPart>
      }
      subtitle={<span className={HERO_SUBTITLE_CLASS}>{detail.hero.symbol}</span>}
      contractLine={
        <HeroContractLine {...identity} />
      }
      links={
        <HeroLinks
          xLabel={t("X")}
          onWebsite={() => openExternal(websiteHref)}
          onX={() => openExternal(`https://x.com/search?q=${encodeURIComponent(detail.hero.symbol)}`)}
          onShare={() => navigator.clipboard.writeText(window.location.href)}
        />
      }
      actions={actions}
    />
  )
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
  const feed = React.useMemo(() => {
    const suppliedFeed = detail.heroFeed ?? getLendMarketHeroFeed(detail.id)
    if (activeMetricTab === metricTabs[1]) {
      return buildLendMetricFeed(detail.supplyBorrow.borrowed, "usdCompact", suppliedFeed)
    }
    if (activeMetricTab === metricTabs[2]) {
      return buildLendMetricFeed(detail.supplyBorrow.utilization, "percent", suppliedFeed, {
        headlineValue: `${(detail.supplyBorrow.utilization.aggregate ?? latestValue(detail.supplyBorrow.utilization.points) ?? 0).toFixed(2)}%`,
        valueFormat: "percent",
      })
    }
    return suppliedFeed
  }, [
    activeMetricTab,
    detail.heroFeed,
    detail.id,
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

function buildLendMetricFeed(
  series: LendMarketDetail["supplyBorrow"]["supplied"],
  valueFormat: ChartValueFormat,
  fallback: ChartFeed,
  overrides?: Partial<Pick<ChartFeed, "headlineValue" | "valueFormat">>,
): ChartFeed {
  const points = series.points.map((point) => ({
    time: Date.parse(point.t),
    value: point.v,
    label: formatChartPointLabel(point.t),
  }))
  const latest = series.aggregate ?? points[points.length - 1]?.value ?? 0
  const first = points[0]?.value ?? latest
  const pct = first ? ((latest - first) / first) * 100 : 0
  const rangeData = makeRangeData(points.length ? points : fallback.rangeData["1D"])
  return {
    headlineValue: overrides?.headlineValue ?? formatChartValue(valueFormat, latest),
    headlineDelta: `${Math.abs(pct).toFixed(2)}%`,
    deltaTone: pct < 0 ? "negative" : "positive",
    rangeData,
    valueFormat: overrides?.valueFormat ?? valueFormat,
  }
}

function makeRangeData(points: ChartFeed["rangeData"]["1D"]): ChartRangeData {
  return {
    "1D": points,
    "1W": points.slice(-7),
    "1M": points.slice(-30),
    "3M": points.slice(-90),
    "1Y": points.slice(-365),
    All: points,
  }
}

function latestValue(points: LendMarketDetail["supplyBorrow"]["supplied"]["points"]) {
  return points[points.length - 1]?.v
}
