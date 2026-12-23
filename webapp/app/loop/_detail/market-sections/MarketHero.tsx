"use client"

import * as React from "react"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { emptyHeroFeed } from "@/app/lib/chart-feeds"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { HeroContractLine } from "@/app/components/hero-contract-line"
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
  HeroTitlePhoneTag,
  HeroTwoPartTitle,
} from "@/app/borrow/_detail/ui/DetailHeroLayout"

type MarketHeroProps = {
  detail: LoopMarketDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  hideIdentity?: boolean
}

/**
 * The pool's three links (C36): the pool on Uniswap (its own v4 page on a real chain, else the pools list), X on the
 * pair and DeFiLlama; the page also puts them on a phone's back row (C40).
 */
export function MarketHeroLinks({ detail }: { detail: LoopMarketDetail }) {
  const [first, second] = detail.hero.visuals
  const mode = useNetworkMode()
  const links = poolLearnLinks({
    venue: versionedVenue(detail.hero.venue, detail.market.poolVenue, "Uniswap v4"),
    chainLabel: detail.hero.chain,
    poolKey: detail.market.poolId,
    realNetwork: mode === null,
    // A testnet's pools are on no DEX list (B8).
    testnet: isTestnetMode(mode),
    symbols: [first?.symbol ?? "", second?.symbol ?? ""],
  })
  return <HeroLinks links={links} />
}

export function MarketHeroIdentity({
  detail,
  leading,
  actions,
  className,
}: {
  detail: LoopMarketDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  const { t } = useTranslation()
  const heroMorphKey = useHereMorphKey()
  const contract = detail.hero.contract
  const title = translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)
  const [first, second] = detail.hero.visuals
  // The identity row's chips, also handed to this page's next loading shell (T4). UX19 (Josue, 5 Dec): two, the
  // network and the market's address; the venue and fee tier are in About.
  const identity = {
    chainLabel: detail.hero.chain,
    contract,
  }
  useHereMorphTarget({
    title,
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
      title={
        // Phones: only the pair on the title line; "Borrow GHO" sits on the chip row (C25).
        <h1 className={HERO_TITLE_CLASS}>
          <HeroTwoPartTitle title={title} />
        </h1>
      }
      contractLine={<HeroContractLine {...identity} lead={<HeroTitlePhoneTag title={title} />} />}
      links={<MarketHeroLinks detail={detail} />}
      actions={actions}
    />
  )
}

export function MarketHero(props: MarketHeroProps) {
  // `detail` is the server snapshot from services/convex: the sole public metric source.
  return <MarketHeroView {...props} />
}

function MarketHeroView({ detail, leading, actions, className, hideIdentity = false }: MarketHeroProps) {
  const { t } = useTranslation()
  // Josue, 22 Dec: the collateral side (Deposited) and the debt side, which is its Loop Spoke on the Hub: what this
  // market borrowed, the Spoke's draw cap (shared by the loops on that Spoke) and the Spoke's utilization.
  const metricTabs = React.useMemo(() => [t("Deposited"), t("Borrowed"), t("Draw cap"), t("Utilization")], [t])
  const [activeMetricTab, setActiveMetricTab] = React.useState(metricTabs[0])
  React.useEffect(() => {
    setActiveMetricTab(metricTabs[0])
  }, [metricTabs])
  const feed = React.useMemo(() => {
    const fallback = detail.heroFeed ?? emptyHeroFeed()
    if (activeMetricTab === metricTabs[1]) return detail.heroBorrowedFeed ?? emptyHeroFeed()
    if (activeMetricTab === metricTabs[2]) return detail.heroDrawCapFeed ?? emptyHeroFeed()
    if (activeMetricTab === metricTabs[3]) {
      return detail.heroSpokeUtilizationFeed ?? detail.heroUtilizationFeed ?? emptyHeroFeed("percent")
    }
    return fallback
  }, [
    activeMetricTab,
    detail.heroBorrowedFeed,
    detail.heroDrawCapFeed,
    detail.heroFeed,
    detail.heroSpokeUtilizationFeed,
    detail.heroUtilizationFeed,
    metricTabs,
  ])

  return (
    <HeroSection className={className} testId="market-hero">
      {hideIdentity ? null : <MarketHeroIdentity detail={detail} leading={leading} actions={actions} />}

      <HeroChartCard testId="market-hero-chart-card">
        <MarketHeroChart
          feed={feed}
          defaultRange="1M"
          // The ranges Borrow's pool page offers, 1D included, on the pool's own lines (B18); the Draw cap and
          // Utilization lines are the Spoke's, read as the Borrow asset page reads them, without 1D.
          showEmptyRanges
          hideIntradayRange={activeMetricTab === metricTabs[2] || activeMetricTab === metricTabs[3]}
          gradientId={`loopHeroFill-${detail.id}`}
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

function TokenAvatar({ visual }: { visual: LoopMarketDetail["hero"]["visuals"][number] }) {
  return (
    <HeroTokenAvatar
      label={visual.symbol}
      iconUrl={visual.iconUrl}
      shortLabel={visual.shortLabel}
      textClass={visual.textClass}
    />
  )
}
