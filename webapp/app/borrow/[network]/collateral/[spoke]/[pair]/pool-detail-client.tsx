"use client"

import { collateralRiskPctOf } from "@/app/lib/detail-page/governance-display"
import { poolAboutKind } from "@/app/lib/detail-page/about-description"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { CollateralBandsSection } from "@/app/components/detail-page/collateral-bands-section"
import { tierBand, type CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import * as React from "react"
import { useRouter } from "next/navigation"
import dynamic from "next/dynamic"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import type { AboutCard, PoolDetail } from "@/app/lib/borrow-detail"
import { poolPageKeyStatistics } from "@/app/lib/borrow-detail/pool-key-stats"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame } from "@/app/borrow/_detail/ui/DetailPageFrame"
import {
  withGovernanceParameterView,
} from "@/app/borrow/_detail/lib/governance-parameters"
import { PoolHero, PoolHeroIdentity, PoolHeroLinks } from "@/app/borrow/_detail/pool-sections"
import { KeyStatisticsPanel, splitKeyStats } from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"
import { PoolBorrowSidebar } from "@/app/borrow/_detail/sidebars"
import { useIncreasePositions, usePoolBand } from "@/app/borrow/_detail/sidebars/PoolBorrowSidebar"
import { Dialog } from "@/components/ui/dialog"
import { SheetContent } from "@/components/ui/sheet"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AvanaIdentityContext, useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { mapBorrowSessionRows, mapBorrowTxRow } from "@/app/lib/detail-page/transaction-history"
import {
  DeferredDetailContent,
  DeferredDetailPlaceholder,
  detailAnalyticsSectionClass,
  detailAnalyticsStackClass,
} from "@/app/components/detail-page-primitives"
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"
import { marketHref } from "@/app/lib/market-address/book"

// The sidebar's forms draw in place once downloaded: never suspend the page to its loading stand-in.
const PledgedLiquidityIncrease = preloadedComponent(
  () => import("@/app/borrow/_detail/sidebars/PledgedLiquidityIncrease").then((mod) => mod.PledgedLiquidityIncrease),
  () => null,
)
const RiskSection = dynamic(
  () => import("@/app/borrow/_detail/pool-sections/RiskSection").then((mod) => mod.RiskSection),
  { ssr: false },
)
const PoolAnalyticsStack = dynamic(() => import("./pool-analytics-stack").then((mod) => mod.PoolAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})
const UniswapV2PositionActions = preloadedComponent(
  () => import("@/app/borrow/_detail/sidebars/UniswapV2PositionActions").then((mod) => mod.UniswapV2PositionActions),
  () => null,
)

function poolKeyStatistics(detail: PoolDetail, about: AboutCard) {
  return poolPageKeyStatistics(detail.keyStatistics ?? detail.quickStats, {
    pledgedUsd: detail.heroFeed?.rangeData.All.at(-1)?.value,
    borrowedUsd: detail.heroBorrowedFeed?.rangeData.All.at(-1)?.value,
    borrowCapacity: about.governanceParameters?.parameters.find((parameter) => parameter.id === "borrowCapacity")?.value,
    feeAprPct: detail.row.fixture ? (detail.row.aprMin + detail.row.aprMax) / 2 : null,
  })
}

type Props = {
  detail: PoolDetail
  bands?: readonly CollateralBand[]
  bandSlugs?: readonly string[]
  /** The band the address names: a fee tier's own address opens on that tier. */
  pageSlug?: string
}

export function PoolDetailClient({ detail, bands = [], bandSlugs, pageSlug }: Props) {
  const { t } = useTranslation()
  const { walletAddress } = React.useContext(AvanaIdentityContext) ?? {}
  const { authedWallet, pledgedPositions, pledgedValuesUsd } = useIncreasePositions(detail, bandSlugs)
  const band = usePoolBand(detail, bandSlugs)
  // A fee tier's own address opens on that tier's Full range; the pair's main address opens as before.
  const pageTier = bands.find((b) => b.slug === pageSlug)?.feeTier
  const mainTier = bands.find((b) => b.slug === bandSlugs?.[0])?.feeTier
  const openingSlug =
    pageTier != null && pageTier !== mainTier
      ? (tierBand(bands, pageTier, "full", pageSlug)?.slug ?? band.options[0]?.marketId)
      : band.options[0]?.marketId
  const sandbox = useIsSandbox()
  const [increaseOpen, setIncreaseOpen] = React.useState(false)
  const canIncrease = Boolean(!sandbox && authedWallet && (pledgedPositions.length || increaseOpen))
  const session = useBorrowSessionContextOptional()
  const about = withGovernanceParameterView(detail.about, detail.protocolParameters, "collateral", [], { collateralFactorApart: sandbox })
  const keyStatistics = React.useMemo(() => poolKeyStatistics(detail, about), [about, detail])
  const keyStats = React.useMemo(
    () => splitKeyStats(keyStatistics, ["totalPledged", "totalBorrowed", "borrowCapacity", "feeApr24h"]),
    [keyStatistics],
  )
  const seedRows = React.useMemo(() => detail.transactions.map(mapBorrowTxRow), [detail.transactions])
  const sessionRows = React.useMemo(
    () => mapBorrowSessionRows(session?.transactionHistory ?? [], detail.row.id, undefined, "pool", walletAddress),
    [detail.row.id, session?.transactionHistory, walletAddress],
  )
  const router = useRouter()
  const actionCount = sessionRows.length
  const seenActions = React.useRef(actionCount)
  React.useEffect(() => {
    if (actionCount <= seenActions.current) return
    seenActions.current = actionCount
    router.refresh()
    const timers = [15_000, 45_000].map((ms) => window.setTimeout(() => router.refresh(), ms))
    return () => timers.forEach((timer) => window.clearTimeout(timer))
  }, [actionCount, router])

  return (
    <DetailPageFrame
      crumbLabel={t("Borrow")}
      crumbHref="/borrow"
      name={detail.hero.name}
      identity={<PoolHeroIdentity detail={detail} className="pb-0" />}
      crumbLinks={<PoolHeroLinks detail={detail} />}
      sidebar={
        <DetailSidebarSession>
          <PoolBorrowSidebar detail={detail} bandSlugs={bandSlugs} />
        </DetailSidebarSession>
      }
      mobileBar={
        <>
          <DetailMobileActions
            product="pool"
            href={(kind) =>
              actionPagePath("borrow", kind, {
                market: band.bandFor(kind) || detail.id,
                return: marketHref("pool", detail.id),
              })
            }
            more={
              authedWallet && canIncrease
                ? [{ key: "increase", label: "Increase", onSelect: () => setIncreaseOpen(true) }]
                : undefined
            }
          />
          {authedWallet && canIncrease ? (
            <Dialog key={`${authedWallet}:${detail.id}`} open={increaseOpen} onOpenChange={setIncreaseOpen}>
              {/* No title inside the action card: the shared sheet names it for screen readers. */}
              <SheetContent title={t("Increase")}>
                <PledgedLiquidityIncrease
                  key={`${authedWallet}:${detail.id}`}
                  wallet={authedWallet}
                  marketId={detail.id}
                  positions={pledgedPositions}
                  valuesUsd={pledgedValuesUsd}
                  closeHref={marketHref("pool", detail.id)}
                />
              </SheetContent>
            </Dialog>
          ) : null}
        </>
      }
    >
      <PoolHero detail={detail} hideIdentity className="mb-12" />
      {/* Wraps and unwraps real Uniswap v2 LP on chain: not part of the Sandbox. */}
      {authedWallet && !sandbox ? <UniswapV2PositionActions marketId={detail.id} wallet={authedWallet} /> : null}

      <AboutNewsSection
        collateralRiskPct={collateralRiskPctOf(detail.risk)}
        aboutTemplate={{ kind: poolAboutKind(detail.hero.venue), pair: detail.hero.name, venue: detail.hero.venue, chain: detail.hero.chain }}
        afterParameters={<DetailOracle scope="pool" slug={detail.id} symbol={detail.hero.visuals[0].symbol} pairSymbol={detail.hero.visuals[1]?.symbol} priceUsd={null} chain={detail.hero.chain} />}
        about={about}
        aboutLinks={{ xUrl: detail.hero.xUrl }}
        aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
        compactAboutTitle
        newsImageUrl={detail.hero.visuals[0].iconUrl ?? detail.hero.visuals[1].iconUrl ?? undefined}
        newsImageLabel={detail.hero.name}
        mediaVariant="icon"
        afterAbout={
          <>
            {/* Four top-row figures, the rest in one card under them. */}
            <KeyStatisticsPanel
              testId="pool-key-statistics"
              hero={keyStats.hero}
              groups={[{ id: "market", label: t("Market"), rows: keyStats.rest }]}
            />
            <CollateralBandsSection
              bands={bands}
              token0Symbol={detail.row.visuals[0].symbol}
              token1Symbol={detail.row.visuals[1].symbol}
              ownSlug={openingSlug}
              keyStatisticsAddBands
              liquidationBonusRange={
                about.governanceParameters?.parameters.find((parameter) => parameter.id === "liquidationPenalty")?.value
              }
            />
            <DeferredDetailContent>
              <RiskSection detail={detail} />
            </DeferredDetailContent>
          </>
        }
        className="pt-0"
      />

      <section aria-label={t("Pool analytics")} className={detailAnalyticsSectionClass}>
        <DeferredDetailContent className={detailAnalyticsStackClass}>
          <PoolAnalyticsStack detail={detail} seedRows={seedRows} sessionRows={sessionRows} />
        </DeferredDetailContent>
      </section>
    </DetailPageFrame>
  )
}
