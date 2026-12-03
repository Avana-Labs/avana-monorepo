"use client"

import { useIsSandbox } from "@/app/lib/network-mode/client"
import { CollateralBandsSection } from "@/app/components/detail-page/collateral-bands-section"
import type { CollateralBand } from "@/app/lib/detail-page/collateral-bands"
import * as React from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { ActionIcon } from "@/app/components/action-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import type { AboutCard, PoolDetail } from "@/app/lib/borrow-detail"
import { poolPageKeyStatistics } from "@/app/lib/borrow-detail/pool-key-stats"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import {
  withGovernanceParameterView,
} from "@/app/borrow/_detail/lib/governance-parameters"
import { PoolHero, PoolHeroIdentity, QuickStatsGrid } from "@/app/borrow/_detail/pool-sections"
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
  DetailPageWidth,
  MobileDetailActionBar,
} from "@/app/components/detail-page-primitives"
import { NAV_BACK } from "@/app/components/page-transition"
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

/** A mobile action-bar button: icon from `sm` up, and a label that may wrap rather than overflow its cell. */
const MOBILE_ACTION_CLASS =
  "min-w-0 gap-2.5 whitespace-normal px-2 text-center font-normal leading-tight max-sm:[&_svg]:hidden [&_svg]:size-5"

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
  const seedRows = React.useMemo(() => detail.transactions.map(mapBorrowTxRow), [detail.transactions])
  const sessionRows = React.useMemo(
    () => mapBorrowSessionRows(session?.transactionHistory ?? [], detail.row.id, undefined, "pool", walletAddress),
    [detail.row.id, session?.transactionHistory, walletAddress],
  )

  return (
    <div className="bg-background">
      <main className="pb-24 pt-6 md:pb-12 md:pt-10">
        <div className="container mx-auto px-4">
          <DetailPageWidth>
            <nav
              aria-label={t("Breadcrumb")}
              className="mb-4 flex items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]"
            >
              <Link href="/borrow" transitionTypes={[NAV_BACK]} className="transition-colors hover:text-foreground">
                {t("Borrow")}
              </Link>
              <span aria-hidden className="font-normal text-muted-foreground">
                ›
              </span>
              <span className="font-normal text-foreground">{detail.hero.name}</span>
            </nav>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20">
            <div className="min-w-0 border-b border-border pb-5 lg:col-span-2">
              <PoolHeroIdentity detail={detail} className="pb-0" />
            </div>

            <div className="min-w-0 lg:col-start-1 lg:row-start-2">
              <PoolHero detail={detail} hideIdentity className="mb-12" />
              {/* Wraps and unwraps real Uniswap v2 LP on chain: not part of the Sandbox. */}
              {authedWallet && !sandbox ? <UniswapV2PositionActions marketId={detail.id} wallet={authedWallet} /> : null}

              <AboutNewsSection
                afterParameters={<DetailOracle scope="pool" slug={detail.id} symbol={detail.hero.visuals[0].symbol} pairSymbol={detail.hero.visuals[1]?.symbol} priceUsd={null} />}
                about={about}
                aboutLinks={{ xUrl: detail.hero.xUrl }}
                aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
                compactAboutTitle
                newsImageUrl={detail.hero.visuals[0].iconUrl ?? detail.hero.visuals[1].iconUrl ?? undefined}
                newsImageLabel={detail.hero.name}
                mediaVariant="icon"
                afterAbout={
                  <>
                    <section aria-label={t("Key Statistics")} className="space-y-6">
                      <h2 className="text-[22px] font-normal leading-none tracking-[-0.03em] text-foreground md:text-[24px]">
                        {t("Key Statistics")}
                      </h2>
                      <QuickStatsGrid
                        detail={{ hero: detail.hero, quickStats: keyStatistics }}
                        product="borrow"
                        hideRisk
                        pricePair={[detail.row.visuals[0].symbol, detail.row.visuals[1].symbol]}
                      />
                    </section>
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
            </div>

            <aside className="hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start">
              <div>
              <DetailSidebarSession>
              <PoolBorrowSidebar detail={detail} bandSlugs={bandSlugs} />
              </DetailSidebarSession>
              </div>
            </aside>
            </div>
          </DetailPageWidth>
        </div>
      </main>

      {/* The same actions as the desktop sidebar (Pledge, Remove, Claim, and Increase when the wallet has a
          pledged position). Phones drop the icons so three or four labels fit side by side. */}
      <MobileDetailActionBar className={`grid gap-2 sm:gap-3 ${canIncrease ? "grid-cols-4" : "grid-cols-3"}`}>
        <Link
          href={actionPagePath("borrow", "supply", {
            market: band.bandFor("supply") || detail.id,
            return: `/borrow/markets/${detail.id}`,
          })}
          className={secondaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}
        >
          <ActionIcon label="Pledge" />
          {t("Pledge")}
        </Link>
        <Link
          href={actionPagePath("borrow", "remove", {
            market: band.bandFor("remove") || detail.id,
            return: `/borrow/markets/${detail.id}`,
          })}
          className={secondaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}
        >
          <ActionIcon label="Remove" />
          {t("Remove")}
        </Link>
        <Link
          href={actionPagePath("borrow", "claim", {
            market: band.bandFor("claim") || detail.id,
            return: `/borrow/markets/${detail.id}`,
          })}
          className={secondaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}
        >
          <ActionIcon label="Collect fees" />
          {t("Collect fees")}
        </Link>
        {authedWallet && canIncrease ? (
          <Dialog key={`${authedWallet}:${detail.id}`} open={increaseOpen} onOpenChange={setIncreaseOpen}>
            <DialogTrigger asChild>
              <button type="button" className={secondaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}>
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
        ) : null}
      </MobileDetailActionBar>
    </div>
  )
}
