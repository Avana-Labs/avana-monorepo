"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame } from "@/app/borrow/_detail/ui/DetailPageFrame"
import { KeyStatisticsPanel } from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"
import { AvanaIdentityContext, useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { mapLoopSessionRows, mapLoopTxRow } from "@/app/lib/detail-page/transaction-history"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import {
  DeferredDetailContent,
  DeferredDetailPlaceholder,
  detailAnalyticsSectionClass,
  detailAnalyticsStackClass,
} from "@/app/components/detail-page-primitives"
import { MarketHero, MarketHeroIdentity, MarketHeroLinks, MarketSidebar } from "@/app/loop/_detail"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import { useExactCompact } from "@/app/lib/currency/use-exact-compact"
import { buildLoopKeyStatistics, type LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopAboutDescription } from "@/app/lib/loop-system/content"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { CollateralBandsSection } from "@/app/components/detail-page/collateral-bands-section"
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"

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
  // Static copy and the stats from the market row, through t().
  // The Loop copy over the LP pool's own about card (stats, history, governance parameters).
  const about = React.useMemo(
    () => ({
      ...(detail.pool?.about ?? { stats: [], history: [] }),
      description: loopAboutDescription(detail.market, t),
    }),
    [detail.market, detail.pool?.about, t],
  )
  // Key Statistics read the page's own figures: "$3.33M", never "$3.3M" (Josue, 22 Dec).
  const exact = useExactCompact()
  const keyStatistics = React.useMemo(() => buildLoopKeyStatistics(detail, t, exact), [exact, detail, t])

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
  // The wallet's LP in this pool, looped or not: the Collateral section opens on its range.
  const ownMarketId = session?.positions.find((position) => position.marketSlug === detail.market.poolSlug)?.marketId
  const ownSlug = detail.bands.find((band) => band.marketId === ownMarketId)?.slug

  // The frame and the phone bar are the loading shell's too (DetailPageFrame), so the page replaces it in place.
  return (
    <DetailPageFrame
      crumbLabel={t("Loop")}
      crumbHref="/loop"
      name={translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)}
      identity={<MarketHeroIdentity detail={detail} className="pb-0" />}
      crumbLinks={<MarketHeroLinks detail={detail} />}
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
        aboutTemplate={{
          kind: "loop",
          pair: detail.hero.name,
          // A Loop market runs on a Uniswap v4 pool with its LoopHook; the pool row names the venue once read.
          venue: [detail.hero.venue ?? "Uniswap v4", detail.hero.feeTier].filter(Boolean).join(" · "),
          debt: detail.market.debt.symbol,
        }}
        afterParameters={<DetailOracle scope="loop" slug={detail.market.poolSlug} symbol={detail.market.token0.symbol} pairSymbol={detail.market.token1.symbol} priceUsd={detail.market.token0.priceUsd} chain={detail.pool?.hero.chain} loanSymbol={detail.market.debt.symbol} />}
        about={about}
        aboutLinks={{ xUrl: detail.pool?.hero.xUrl }}
        aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
        compactAboutTitle
        newsImageUrl={detail.hero.visuals[0]?.iconUrl ?? detail.hero.visuals[1]?.iconUrl ?? undefined}
        newsImageLabel={detail.hero.name}
        afterAbout={
          <>
            {/* One Key Statistics, as on Lend and Borrow (L10): four top-row figures, then the fees, the collateral
                pool and the debt asset in one card. Borrow APY shows once, in the debt asset group. */}
            <KeyStatisticsPanel
              testId="loop-key-statistics"
              hero={keyStatistics.hero}
              groups={[
                { id: "fees", label: t("Fees"), rows: keyStatistics.fees },
                ...(detail.pool
                  ? [{ id: "pool", label: t("Collateral pool"), rows: keyStatistics.pool, spare: keyStatistics.poolSpare }]
                  : []),
                {
                  id: "debt",
                  label: `${t("Debt asset")} · ${detail.market.debt.symbol}`,
                  rows: keyStatistics.debt,
                },
              ]}
            />
            <CollateralBandsSection
              bands={detail.bands}
              token0Symbol={detail.market.token0.symbol}
              token1Symbol={detail.market.token1.symbol}
              ownSlug={ownSlug}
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
