"use client"

import * as React from "react"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { getAssetHeroFeed } from "@/app/lib/chart-feeds"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HeroContractLine, heroVenueLabel } from "@/app/components/hero-contract-line"
import { buildFeedFromRangeSeries, isSafeHeroLink } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import { openExternal } from "@/app/lib/safe-links"
import { MorphPart, useHereMorphKey, useHereMorphTarget } from "@/app/components/morph"
import {
  ASSET_SHORT_LABEL_CLASS,
  HERO_SUBTITLE_CLASS,
  HERO_TITLE_CLASS,
  HeroChartCard,
  HeroIdentityFrame,
  HeroLinks,
  HeroSection,
  HeroTokenAvatar,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"

type Props = {
  detail: AssetDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  hideIdentity?: boolean
}

export function AssetHeroIdentity({
  detail,
  leading,
  actions,
  className,
  spokeName,
}: {
  detail: AssetDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  /** The Spoke's listing name from a market on it ("Uniswap v3 Stable"), when the asset's own labels carry none. */
  spokeName?: string | null
}) {
  const heroMorphKey = useHereMorphKey()
  const contract = detail.hero.contract ?? null
  const websiteHref = isSafeHeroLink(detail.hero.websiteUrl) ? detail.hero.websiteUrl : (contract?.explorerHref ?? null)
  const showSymbol =
    detail.hero.symbol.trim().length > 0 &&
    detail.hero.symbol.trim().toLowerCase() !== detail.hero.name.trim().toLowerCase()
  const { visual } = detail.hero
  // The identity row's chips, also handed to this page's next loading shell (T4). The Spoke the asset is borrowed
  // from ("Uniswap v4 · Stable"); a raw Spoke id is not a name.
  const identity = {
    venueLabel: heroVenueLabel(
      detail.row?.contextLabel,
      detail.row?.spokeLabel && detail.row.spokeLabel !== detail.row.spokeId ? detail.row.spokeLabel : null,
      spokeName,
    ),
    chainLabel: detail.hero.chain,
    contract,
  }
  useHereMorphTarget({
    title: detail.hero.name,
    subtitle: showSymbol ? detail.hero.symbol : undefined,
    icons: [{ url: visual.iconUrl, label: detail.hero.symbol, textClass: visual.textClass }],
    identity,
  })

  return (
    <HeroIdentityFrame
      className={className}
      leading={leading}
      icons={
        <MorphPart morphKey={heroMorphKey} part="icon">
          <HeroTokenAvatar
            label={detail.hero.symbol}
            iconUrl={visual.iconUrl}
            shortLabel={visual.shortLabel}
            textClass={visual.textClass}
            shortLabelClassName={ASSET_SHORT_LABEL_CLASS}
          />
        </MorphPart>
      }
      titleMorphKey={heroMorphKey}
      title={<h1 className={HERO_TITLE_CLASS}>{detail.hero.name}</h1>}
      subtitle={showSymbol ? <span className={HERO_SUBTITLE_CLASS}>{detail.hero.symbol}</span> : null}
      contractLine={
        <HeroContractLine {...identity} />
      }
      links={
        <HeroLinks
          xLabel="X"
          onWebsite={() => openExternal(websiteHref)}
          onX={() =>
            openExternal(
              isSafeHeroLink(detail.hero.xUrl)
                ? detail.hero.xUrl
                : `https://x.com/search?q=${encodeURIComponent(detail.hero.symbol)}`,
            )
          }
          onShare={() => navigator.clipboard.writeText(window.location.href)}
        />
      }
      actions={actions}
    />
  )
}

export function AssetHero(props: Props) {
  // `detail` already contains the server-preloaded Convex snapshot. Rendering it
  // directly prevents a second client-side series from replacing visible values.
  return <AssetHeroView {...props} />
}

function AssetHeroView({ detail, leading, actions, className, hideIdentity = false }: Props) {
  const { t } = useTranslation()
  const metricTabs = React.useMemo(() => [t("Deposited"), t("Borrowed"), t("Utilization")], [t])
  const [activeMetricTab, setActiveMetricTab] = React.useState(metricTabs[0])
  React.useEffect(() => {
    setActiveMetricTab(metricTabs[0])
  }, [metricTabs])
  // Prefer Convex-backed feeds for every hero tab (mirrors PoolHero). Borrowed/Utilization
  // used to read only the PRNG mock series; now they fall back to it only when Convex is
  // unseeded, so all three tabs agree with the live market size.
  const feed = React.useMemo(() => {
    const fallback = detail.heroFeed ?? getAssetHeroFeed(detail.id)
    if (activeMetricTab === metricTabs[1]) {
      return (
        detail.heroBorrowedFeed ?? buildFeedFromRangeSeries(detail.heroMetric.series.borrow, "usdCompact", fallback)
      )
    }
    if (activeMetricTab === metricTabs[2]) {
      return (
        detail.heroUtilizationFeed ??
        buildFeedFromRangeSeries(detail.heroMetric.series.utilization, "percent", fallback)
      )
    }
    return (
      detail.heroFeed ??
      buildFeedFromRangeSeries(detail.heroMetric.series.supply, "usdCompact", getAssetHeroFeed(detail.id))
    )
  }, [
    activeMetricTab,
    detail.heroFeed,
    detail.heroBorrowedFeed,
    detail.heroUtilizationFeed,
    detail.heroMetric.series,
    detail.id,
    metricTabs,
  ])

  return (
    <HeroSection className={className} testId="asset-hero">
      {hideIdentity ? null : <AssetHeroIdentity detail={detail} leading={leading} actions={actions} />}

      <HeroChartCard testId="asset-hero-chart-card">
        <MarketHeroChart
          feed={feed}
          defaultRange="1M"
          showEmptyRanges
          hideIntradayRange
          gradientId={`assetHeroFill-${detail.id}`}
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
