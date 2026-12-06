"use client"

import * as React from "react"
import type { PoolDetail } from "@/app/lib/borrow-detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { getPoolHeroFeed } from "@/app/lib/chart-feeds"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HeroContractLine, heroVenueLabel } from "@/app/components/hero-contract-line"
import { buildFeedFromRangeSeries, isSafeHeroLink } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import { openExternal } from "@/app/lib/safe-links"
import { dexLinksFor } from "@/app/lib/detail-page/dex-links"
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
  POOL_SHARE_ICON_CLASS,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"

type PoolHeroProps = {
  detail: PoolDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  hideIdentity?: boolean
}

/**
 * The pool's round links (website, X, share). The identity row shows them from `sm` up; on phones the page puts them
 * at the end of the breadcrumb row (DetailPageFrame's `crumbLinks`), so they no longer take a row of their own.
 */
export function PoolHeroLinks({ detail }: { detail: PoolDetail }) {
  const { t } = useTranslation()
  const contract = detail.hero.contract ?? null
  const websiteHref = isSafeHeroLink(detail.hero.explorerUrl)
    ? detail.hero.explorerUrl
    : (contract?.explorerHref ?? null)
  const xHref = isSafeHeroLink(detail.hero.xUrl) ? detail.hero.xUrl : null
  // UX21 (Josue, 5 Dec): the globe opens the pool's DEX. The page has no DEX pool address, so its row is the pools list.
  const dex = dexLinksFor({
    venue: detail.row.dexLabel || detail.hero.venue,
    chainLabel: detail.hero.chain,
    realNetwork: useNetworkMode() === null,
  })
  return (
    <HeroLinks
      dex={dex}
      explorerHref={websiteHref}
      xLabel={t("X")}
      onWebsite={() => openExternal(websiteHref)}
      onX={() => openExternal(xHref)}
      onShare={() => navigator.clipboard.writeText(window.location.href)}
      shareIconClassName={POOL_SHARE_ICON_CLASS}
    />
  )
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
  // The identity row's chips, also handed to this page's next loading shell (T4). UX19 (Josue, 5 Dec): three, the
  // network, the pool's family ("Uniswap v3 Stable") and its address; the fee tier is in About.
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
      linksFrom="sm"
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
  // The route already merges its server-preloaded Convex series into `detail`.
  // Keep that first real snapshot through hydration instead of handing the chart
  // to a second client subscription whose initial result can replace the numbers.
  return <PoolHeroView {...props} />
}

function PoolHeroView({ detail, leading, actions, className, hideIdentity = false }: PoolHeroProps) {
  const { t } = useTranslation()
  const metricTabs = React.useMemo(() => [t("Deposited"), t("Borrowed"), t("Utilization")], [t])
  const [activeMetricTab, setActiveMetricTab] = React.useState(metricTabs[0])
  React.useEffect(() => {
    setActiveMetricTab(metricTabs[0])
  }, [metricTabs])
  // Prefer Convex-backed feeds for every hero tab. Borrowed/Utilization used to
  // read mock series seeded from spoke.liquidityUsd (~$1.25B), which disagreed
  // with the Convex deposited total (~$63M) on the same page.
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
