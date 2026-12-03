"use client"

import { useIsSandbox } from "@/app/lib/network-mode/client"
import { CollateralBandsSection } from "@/app/components/detail-page/collateral-bands-section"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import * as React from "react"
import dynamic from "next/dynamic"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import type { AboutCard, PoolDetail } from "@/app/lib/borrow-detail"
import { poolPageKeyStatistics } from "@/app/lib/borrow-detail/pool-key-stats"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame, NARROW_ACTION_CLASS } from "@/app/borrow/_detail/ui/DetailPageFrame"
import {
  withGovernanceParameterView,
} from "@/app/borrow/_detail/lib/governance-parameters"
import { PoolHero, PoolHeroIdentity, PoolHeroLinks } from "@/app/borrow/_detail/pool-sections"
import { KeyStatisticsPanel, splitKeyStats } from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"
import { PoolBorrowSidebar } from "@/app/borrow/_detail/sidebars"
import { useIncreasePositions, usePoolBand } from "@/app/borrow/_detail/sidebars/PoolBorrowSidebar"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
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

const PledgedLiquidityIncrease = dynamic(() =>
  import("@/app/borrow/_detail/sidebars/PledgedLiquidityIncrease").then((mod) => mod.PledgedLiquidityIncrease),
)
const RiskSection = dynamic(
  () => import("@/app/borrow/_detail/pool-sections/RiskSection").then((mod) => mod.RiskSection),
  { ssr: false },
)
const PoolAnalyticsStack = dynamic(() => import("./pool-analytics-stack").then((mod) => mod.PoolAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})
const UniswapV2PositionActions = dynamic(() =>
  import("@/app/borrow/_detail/sidebars/UniswapV2PositionActions").then((mod) => mod.UniswapV2PositionActions),
)

/** Key Statistics at the chart's latest Total Pledged and Total Borrowed, with the market's Borrow capacity. */
function poolKeyStatistics(detail: PoolDetail, about: AboutCard) {
  return poolPageKeyStatistics(detail.keyStatistics ?? detail.quickStats, {
    pledgedUsd: detail.heroFeed?.rangeData.All.at(-1)?.value,
    borrowedUsd: detail.heroBorrowedFeed?.rangeData.All.at(-1)?.value,
    borrowCapacity: about.governanceParameters?.parameters.find((parameter) => parameter.id === "borrowCapacity")?.value,
  })
}

type Props = {
  detail: PoolDetail
  /** The pool's collateral bands (the Collateral bands section). */
  bands?: readonly CollateralBand[]
  /** The pool's band market slugs, canonical first. */
  bandSlugs?: readonly string[]
}

/**
 * Two-column detail page for a single LP collateral pool.
 *
 * Desktop: sections fill the left column; `PoolBorrowSidebar` (homepage
 * CompactBorrowCard reused) sticks on the right. Mobile: sections stack and
 * the sidebar collapses into a bottom sheet triggered by a fixed button.
 */
export function PoolDetailClient({ detail, bands = [], bandSlugs }: Props) {
  const { t } = useTranslation()
  const { walletAddress } = React.useContext(AvanaIdentityContext) ?? {}
  const { authedWallet, pledgedPositions, pledgedValuesUsd } = useIncreasePositions(detail, bandSlugs)
  const sandbox = useIsSandbox()
  const band = usePoolBand(detail, bandSlugs)
  const [increaseOpen, setIncreaseOpen] = React.useState(false)
  const canIncrease = Boolean(authedWallet && (pledgedPositions.length || increaseOpen))
  const session = useBorrowSessionContextOptional()
  const about = withGovernanceParameterView(detail.about, detail.protocolParameters)
  const keyStatistics = React.useMemo(() => poolKeyStatistics(detail, about), [about, detail])
  // More than four figures: the pledged and borrowed totals, the borrow capacity and the fee APR on top (L10).
  const keyStats = React.useMemo(
    () => splitKeyStats(keyStatistics, ["totalPledged", "totalBorrowed", "borrowCapacity", "feeApr24h"]),
    [keyStatistics],
  )
  const seedRows = React.useMemo(() => detail.transactions.map(mapBorrowTxRow), [detail.transactions])
  const sessionRows = React.useMemo(
    () => mapBorrowSessionRows(session?.transactionHistory ?? [], detail.row.id, undefined, "pool", walletAddress),
    [detail.row.id, session?.transactionHistory, walletAddress],
  )

  // The frame and the phone bar are the loading shell's too (DetailPageFrame), so the page replaces it in place.
  return (
    <DetailPageFrame
      crumbLabel={t("Borrow")}
      crumbHref="/borrow"
      name={detail.hero.name}
      // Phones show the round links on the breadcrumb row; the identity row shows them from `sm` up.
      crumbLinks={<PoolHeroLinks detail={detail} />}
      identity={<PoolHeroIdentity detail={detail} className="pb-0" />}
      sidebar={
        <DetailSidebarSession>
          <PoolBorrowSidebar detail={detail} bandSlugs={bandSlugs} />
        </DetailSidebarSession>
      }
      mobileBar={
        // The same actions as the desktop sidebar (Pledge, Remove, Collect fees, and Increase when the wallet has a
        // pledged position). Phones drop the icons so three or four labels fit side by side.
        <DetailMobileActions
          product="pool"
          href={(kind) =>
            actionPagePath("borrow", kind, {
              market: band.bandFor(kind) || detail.id,
              return: `/borrow/markets/${detail.id}`,
            })
          }
          extra={
            authedWallet && canIncrease ? (
              <Dialog key={`${authedWallet}:${detail.id}`} open={increaseOpen} onOpenChange={setIncreaseOpen}>
                <DialogTrigger asChild>
                  <button
                    type="button"
                    className={secondaryCtaClass({ size: "compact", className: NARROW_ACTION_CLASS })}
                  >
                    {t("Increase")}
                  </button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{t("Increase liquidity")}</DialogTitle>
                    <DialogDescription>{detail.hero.name}</DialogDescription>
                  </DialogHeader>
                  <PledgedLiquidityIncrease
                    key={`${authedWallet}:${detail.id}`}
                    wallet={authedWallet}
                    marketId={detail.id}
                    positions={pledgedPositions}
                    valuesUsd={pledgedValuesUsd}
                  />
                </DialogContent>
              </Dialog>
            ) : null
          }
        />
      }
    >
      <PoolHero detail={detail} hideIdentity className="mb-12" />
      {/* Wraps and unwraps real Uniswap v2 LP on chain: not part of the Sandbox. */}
      {authedWallet && !sandbox ? <UniswapV2PositionActions marketId={detail.id} wallet={authedWallet} /> : null}

      <AboutNewsSection
        aboutTemplate={{ kind: "pool", pair: detail.hero.name, venue: detail.hero.venue, chain: detail.hero.chain }}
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
            {/* Four top-row figures, the rest in one card under them (L10). */}
            <KeyStatisticsPanel
              testId="pool-key-statistics"
              hero={keyStats.hero}
              groups={[{ id: "market", label: t("Market"), rows: keyStats.rest }]}
            />
            <CollateralBandsSection
              bands={bands}
              token0Symbol={detail.row.visuals[0].symbol}
              token1Symbol={detail.row.visuals[1].symbol}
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
