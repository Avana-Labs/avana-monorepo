"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { ActionIcon } from "@/app/components/action-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { FlatStatsGrid, QuickStatsGrid } from "@/app/borrow/_detail/pool-sections"
import { AvanaIdentityContext, useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { mapLoopSessionRows, mapLoopTxRow } from "@/app/lib/detail-page/transaction-history"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DeferredDetailContent,
  DeferredDetailPlaceholder,
  detailAnalyticsSectionClass,
  detailAnalyticsStackClass,
  DetailPageWidth,
  MobileDetailActionBar,
} from "@/app/components/detail-page-primitives"
import { MarketHero, MarketHeroIdentity, MarketSidebar } from "@/app/loop/_detail"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import {
  buildLoopDebtStats,
  buildLoopMarketRates,
  buildLoopPoolStats,
  buildLoopQuickStats,
  type LoopMarketDetail,
} from "@/app/lib/loop-system/detail"
import { loopAboutDescription } from "@/app/lib/loop-system/content"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { CollateralBandsSection } from "@/app/components/detail-page/collateral-bands-section"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { NAV_BACK } from "@/app/components/page-transition"
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"

const RiskSection = dynamic(
  () => import("@/app/borrow/_detail/pool-sections/RiskSection").then((mod) => mod.RiskSection),
  { ssr: false },
)
const LoopAnalyticsStack = dynamic(() => import("./loop-analytics-stack").then((mod) => mod.LoopAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})

/** A mobile action-bar button: icon from `sm` up, and a label that may wrap rather than overflow its cell. */
const MOBILE_ACTION_CLASS =
  "min-w-0 gap-2.5 whitespace-normal px-2 text-center font-normal leading-tight max-sm:[&_svg]:hidden [&_svg]:size-5"

export function MarketDetailClient({ detail }: { detail: LoopMarketDetail }) {
  const session = useLoopSessionContextOptional()
  const { walletAddress = "" } = React.useContext(AvanaIdentityContext) ?? {}
  const { t } = useTranslation()
  const marketId = detail.id
  const { compact } = useCurrency()
  // Static copy and the stats from the market row, through t().
  // The Loop copy over the LP pool's own about card (stats, history, governance parameters).
  const about = React.useMemo(
    () => ({
      ...(detail.pool?.about ?? { stats: [], history: [] }),
      description: loopAboutDescription(detail.market, t),
    }),
    [detail.market, detail.pool?.about, t],
  )
  const quickStats = React.useMemo(() => buildLoopQuickStats(detail, t, compact), [compact, detail, t])
  const marketRates = React.useMemo(() => buildLoopMarketRates(detail, t), [detail, t])
  // The pool block keeps the pool's own stats: fee APRs are in Key Statistics, borrowed and utilization in the debt
  // asset block.
  const poolStats = React.useMemo(() => buildLoopPoolStats(detail.pool?.quickStats ?? []), [detail.pool?.quickStats])
  const debtStats = React.useMemo(() => buildLoopDebtStats(detail, t, compact), [compact, detail, t])

  React.useEffect(() => {
    // The detail's market lets the sidebar actions quote before the markets list arrives.
    session?.hydrateMarkets([detail.market], false)
  }, [detail.market, session?.hydrateMarkets])

  const sessionRows = React.useMemo(
    () =>
      mapLoopSessionRows(
        session?.transactionHistory ?? [],
        marketId,
        detail.row.protocol,
        detail.row.asset,
        walletAddress,
      ),
    [detail.row.asset, detail.row.protocol, marketId, session?.transactionHistory, walletAddress],
  )
  const seedRows = React.useMemo(() => detail.transactions.map(mapLoopTxRow), [detail.transactions])

  return (
    <div className="bg-background">
      <main className="pb-24 pt-12 md:pb-12 md:pt-14">
        <div className="container mx-auto px-4">
          <DetailPageWidth>
            <nav
              aria-label={t("Breadcrumb")}
              className="mb-4 flex items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]"
            >
              <Link href="/loop" transitionTypes={[NAV_BACK]} className="transition-colors hover:text-foreground">
                {t("Loop")}
              </Link>
              <span aria-hidden className="font-normal text-muted-foreground">
                ›
              </span>
              <span className="font-normal text-foreground">
                {translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)}
              </span>
            </nav>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20">
            <div className="min-w-0 border-b border-border pb-5 lg:col-span-2">
              <MarketHeroIdentity detail={detail} className="pb-0" />
            </div>

            <div className="min-w-0 lg:col-start-1 lg:row-start-2">
              <MarketHero detail={detail} hideIdentity className="mb-8" />

              <section aria-label={t("Loop")} className="mb-12 space-y-4" data-testid="loop-strip">
                <FlatStatsGrid stats={[...marketRates, ...quickStats]} columns={3} />
              </section>

              <AboutNewsSection
                afterParameters={<DetailOracle scope="loop" slug={detail.market.poolSlug} symbol={detail.market.token0.symbol} pairSymbol={detail.market.token1.symbol} priceUsd={detail.market.token0.priceUsd} />}
                about={about}
                aboutLinks={{ xUrl: detail.pool?.hero.xUrl }}
                aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
                compactAboutTitle
                newsImageUrl={detail.hero.visuals[0]?.iconUrl ?? detail.hero.visuals[1]?.iconUrl ?? undefined}
                newsImageLabel={detail.hero.name}
                afterAbout={
                  <>
                    {detail.pool ? (
                      <section aria-label={t("Collateral pool")} className="space-y-6">
                        <h2 className="text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
                          {t("Collateral pool")}
                        </h2>
                        <QuickStatsGrid
                          detail={{ hero: detail.pool.hero, quickStats: poolStats }}
                          product="borrow"
                          pricePair={[detail.market.token0.symbol, detail.market.token1.symbol]}
                        />
                      </section>
                    ) : null}
                    <section aria-label={t("Debt asset")} className="space-y-6">
                      <h2 className="text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
                        {t("Debt asset")} · {detail.market.debt.symbol}
                      </h2>
                      <FlatStatsGrid stats={debtStats} />
                    </section>
                    <CollateralBandsSection
                      bands={detail.bands}
                      token0Symbol={detail.market.token0.symbol}
                      token1Symbol={detail.market.token1.symbol}
                    />
                    {detail.pool ? <RiskSection detail={detail.pool} /> : null}
                  </>
                }
                className="pt-0"
              />

              <section aria-label={t("Loop market analytics")} className={detailAnalyticsSectionClass}>
                <DeferredDetailContent className={detailAnalyticsStackClass}>
                  <LoopAnalyticsStack detail={detail} seedRows={seedRows} sessionRows={sessionRows} />
                </DeferredDetailContent>
              </section>
            </div>

            <aside className="hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start">
              <div>
              {/* Guests browse on public data: the embedded actions mount their own session, as on Borrow. */}
              <DetailSidebarSession>
              <MarketSidebar detail={detail} />
              </DetailSidebarSession>
              </div>
            </aside>
            </div>
          </DetailPageWidth>
        </div>
      </main>

      {/* The same three actions as the desktop sidebar (Loop, Deleverage, Close). Phones drop the icons so
          three labels fit side by side. */}
      <MobileDetailActionBar className="grid grid-cols-3 gap-2 sm:gap-3">
        <Link
          href={actionPagePath("loop", "loop", { market: marketId, return: `/loop/markets/${marketId}` })}
          className={primaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}
        >
          <ActionIcon label="Loop" />
          {t("Loop")}
        </Link>
        <Link
          href={actionPagePath("loop", "deleverage", { market: marketId, return: `/loop/markets/${marketId}` })}
          className={secondaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}
        >
          <ActionIcon label="Deleverage" />
          {t("Deleverage")}
        </Link>
        <Link
          href={actionPagePath("loop", "close", { market: marketId, return: `/loop/markets/${marketId}` })}
          className={secondaryCtaClass({ size: "compact", className: MOBILE_ACTION_CLASS })}
        >
          <ActionIcon label="Close" />
          {t("Close")}
        </Link>
      </MobileDetailActionBar>
    </div>
  )
}
