"use client"

import * as React from "react"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { getPoolHeroFeed } from "@/app/lib/chart-feeds"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HeroContractLine, heroVenueLabel } from "@/app/components/hero-contract-line"
import { buildFeedFromRangeSeries } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import { poolLearnLinks } from "@/app/lib/detail-page/learn-links"
import { isTestnetMode, versionedVenue } from "@/app/lib/detail-page/dex-links"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { MorphPart, useHereMorphKey, useHereMorphTarget } from "@/app/components/morph"
import {
  HERO_TITLE_CLASS,
  HeroAvatarPair,
  HeroChartCard,
  HeroIdentityFrame,
  HeroLinks,
  HeroSection,
  HeroTokenAvatar,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"

type PoolHeroProps = {
  detail: PoolDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  hideIdentity?: boolean
}

export function PoolHeroLinks({ detail }: { detail: PoolDetail }) {
  const mode = useNetworkMode()
  const links = poolLearnLinks({
    venue: versionedVenue(detail.row.dexLabel, detail.hero.venue, detail.hero.marketLabel, detail.row.spokeLabel),
    chainLabel: detail.hero.chain,
    realNetwork: mode === null,
    testnet: isTestnetMode(mode),
    symbols: detail.hero.visuals.map((visual) => visual.symbol),
  })
  return <HeroLinks links={links} />
}

export function PoolHeroIdentity({
  detail,
  leading,
  actions,
  className,
}: {
  detail: PoolDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  const heroMorphKey = useHereMorphKey()
  const contract = detail.hero.contract ?? null
  const [first, second] = detail.hero.visuals
  const identity = {
    chainLabel: detail.hero.chain,
    venueLabel: heroVenueLabel(
      detail.hero.venue.split(" · ")[0],
      detail.hero.marketLabel,
      detail.row.spokeLabel,
      detail.row.dexLabel,
    ),
    contract,
  }
  useHereMorphTarget({
    title: detail.hero.name,
    icons: [first, second]
      .filter(Boolean)
      .map((visual) => ({ url: visual.iconUrl, label: visual.symbol, textClass: visual.textClass })),
    identity,
  })

  return (
    <HeroIdentityFrame
      className={className}
      leading={leading}
      icons={
        <HeroAvatarPair>
          <MorphPart morphKey={heroMorphKey} part="icon">
            <TokenAvatar visual={first} />
          </MorphPart>
          <MorphPart morphKey={heroMorphKey} part="icon-2">
            <TokenAvatar visual={second} />
          </MorphPart>
        </HeroAvatarPair>
      }
      titleMorphKey={heroMorphKey}
      title={<h1 className={HERO_TITLE_CLASS}>{detail.hero.name}</h1>}
      contractLine={
        <HeroContractLine {...identity} />
      }
      links={<PoolHeroLinks detail={detail} />}
      actions={actions}
    />
  )
}

export function PoolHero(props: PoolHeroProps) {
  // Keep that first real snapshot through hydration instead of handing the chart to a second client subscription whose initial result can replace the numbers.
  return <PoolHeroView {...props} />
}

function PoolHeroView({ detail, leading, actions, className, hideIdentity = false }: PoolHeroProps) {
  const { t } = useTranslation()
  const metricTabs = React.useMemo(() => [t("Pledged"), t("Borrowed"), t("Utilization")], [t])
  const [activeMetricTab, setActiveMetricTab] = React.useState(metricTabs[0])
  React.useEffect(() => {
    setActiveMetricTab(metricTabs[0])
  }, [metricTabs])
  const feed = React.useMemo(() => {
    if (activeMetricTab === metricTabs[1]) {
      return (
        detail.heroBorrowedFeed ??
        buildFeedFromRangeSeries(
          detail.heroMetric.series.borrowed,
          "usdCompact",
          detail.heroFeed ?? getPoolHeroFeed(detail.id),
        )
      )
    }
    if (activeMetricTab === metricTabs[2]) {
      return (
        detail.heroUtilizationFeed ??
        buildFeedFromRangeSeries(
          detail.heroMetric.series.utilization,
          "percent",
          detail.heroFeed ?? getPoolHeroFeed(detail.id),
        )
      )
    }
    return (
      detail.heroFeed ??
      buildFeedFromRangeSeries(detail.heroMetric.series.tvl, "usdCompact", getPoolHeroFeed(detail.id))
    )
  }, [
    activeMetricTab,
    detail.heroBorrowedFeed,
    detail.heroFeed,
    detail.heroMetric.series,
    detail.heroUtilizationFeed,
    detail.id,
    metricTabs,
  ])

  return (
    <HeroSection className={className} testId="pool-hero">
      {hideIdentity ? null : <PoolHeroIdentity detail={detail} leading={leading} actions={actions} />}

      <HeroChartCard testId="pool-hero-chart-card">
        <MarketHeroChart
          feed={feed}
          defaultRange="1M"
          showEmptyRanges
          gradientId={`poolHeroFill-${detail.id}`}
          height={310}
          showMeta={false}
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

function TokenAvatar({ visual }: { visual: PoolDetail["hero"]["visuals"][number] }) {
  return (
    <HeroTokenAvatar
      label={visual.symbol}
      iconUrl={visual.iconUrl}
      shortLabel={visual.shortLabel}
      textClass={visual.textClass}
    />
  )
}
