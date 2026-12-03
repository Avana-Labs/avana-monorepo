"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame } from "@/app/borrow/_detail/ui/DetailPageFrame"
import { FlatStatsGrid, QuickStatsGrid } from "@/app/borrow/_detail/pool-sections"
import { AvanaIdentityContext, useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { mapLoopSessionRows, mapLoopTxRow } from "@/app/lib/detail-page/transaction-history"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DeferredDetailContent,
  DeferredDetailPlaceholder,
  detailAnalyticsSectionClass,
  detailAnalyticsStackClass,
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
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

const RiskSection = dynamic(
  () => import("@/app/borrow/_detail/pool-sections/RiskSection").then((mod) => mod.RiskSection),
  { ssr: false },
)
const LoopAnalyticsStack = dynamic(() => import("./loop-analytics-stack").then((mod) => mod.LoopAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})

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
  // The pool group keeps the pool's own stats: fee APRs are in the Loop group, borrowed and utilization in the debt
  // asset group.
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

  // The frame and the phone bar are the loading shell's too (DetailPageFrame), so the page replaces it in place.
  return (
    <DetailPageFrame
      crumbLabel={t("Loop")}
      crumbHref="/loop"
      name={translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)}
      identity={<MarketHeroIdentity detail={detail} className="pb-0" />}
      sidebar={
        // Guests browse on public data: the embedded actions mount their own session, as on Borrow.
        <DetailSidebarSession>
          <MarketSidebar detail={detail} />
        </DetailSidebarSession>
      }
      mobileBar={
        <DetailMobileActions
          product="loop"
          href={(kind) => actionPagePath("loop", kind, { market: marketId, return: `/loop/markets/${marketId}` })}
        />
      }
    >
      {/* About comes right under the chart, as on Lend and Borrow; the figures are in Key Statistics after it (L10). */}
      <MarketHero detail={detail} hideIdentity className="mb-12" />

      <AboutNewsSection
        afterParameters={<DetailOracle scope="loop" slug={detail.market.poolSlug} symbol={detail.market.token0.symbol} pairSymbol={detail.market.token1.symbol} priceUsd={detail.market.token0.priceUsd} chain={detail.pool?.hero.chain} loanSymbol={detail.market.debt.symbol} />}
        about={about}
        aboutLinks={{ xUrl: detail.pool?.hero.xUrl }}
        aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
        compactAboutTitle
        newsImageUrl={detail.hero.visuals[0]?.iconUrl ?? detail.hero.visuals[1]?.iconUrl ?? undefined}
        newsImageLabel={detail.hero.name}
        afterAbout={
          <>
            {/* One Key Statistics, as on Lend and Borrow (L10): the loop's own figures, then the collateral pool's and
                the debt asset's, each under a small label. Borrow APY shows once, in the debt asset group. */}
            <section aria-label={t("Key Statistics")} className="space-y-6" data-testid="loop-key-statistics">
              <h2 className="text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
                {t("Key Statistics")}
              </h2>
              <div className="space-y-8">
                <section aria-label={t("Loop")} className="space-y-4" data-testid="loop-strip">
                  <h3 className={SECTION_TITLE_CLASS}>{t("Loop")}</h3>
                  <FlatStatsGrid stats={[...marketRates, ...quickStats]} columns={4} />
                </section>
                {detail.pool && poolStats.length > 0 ? (
                  <section aria-label={t("Collateral pool")} className="space-y-4">
                    <h3 className={SECTION_TITLE_CLASS}>{t("Collateral pool")}</h3>
                    <QuickStatsGrid
                      detail={{ hero: detail.pool.hero, quickStats: poolStats }}
                      product="borrow"
                      pricePair={[detail.market.token0.symbol, detail.market.token1.symbol]}
                    />
                  </section>
                ) : null}
                {debtStats.length > 0 ? (
                  <section aria-label={t("Debt asset")} className="space-y-4">
                    <h3 className={SECTION_TITLE_CLASS}>
                      {t("Debt asset")} · {detail.market.debt.symbol}
                    </h3>
                    <FlatStatsGrid stats={debtStats} />
                  </section>
                ) : null}
              </div>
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
    </DetailPageFrame>
  )
}
