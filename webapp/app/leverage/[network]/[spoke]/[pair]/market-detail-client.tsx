"use client"

import { collateralRiskPctOf } from "@/app/lib/detail-page/governance-display"
import * as React from "react"
import { makeFunctionReference } from "convex/server"
import dynamic from "next/dynamic"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame } from "@/app/borrow/_detail/ui/DetailPageFrame"
import { KeyStatisticsPanel, KeyStatsHeroRow } from "@/app/borrow/_detail/pool-sections/KeyStatisticsPanel"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { AvanaIdentityContext, useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { mapLoopSessionRows, mapLoopTxRow } from "@/app/lib/detail-page/transaction-history"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useFastQuery } from "@/app/lib/convex/use-fast-query"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import {
  DeferredDetailContent,
  DeferredDetailPlaceholder,
  detailAnalyticsSectionClass,
  detailAnalyticsStackClass,
} from "@/app/components/detail-page-primitives"
import { MarketHero, MarketHeroIdentity, MarketHeroLinks, MarketSidebar } from "@/app/leverage/_detail"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import { useExactCompact } from "@/app/lib/currency/use-exact-compact"
import { buildLoopKeyStatistics, type LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { loopAboutDescription } from "@/app/lib/loop-system/content"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { CollateralBandsSection } from "@/app/components/detail-page/collateral-bands-section"
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"
import { chainName } from "@/app/lib/chains"
import { useActiveChainExplorerBase } from "@/app/lib/activity/receipt-links"
import { explorerAddressUrl } from "@/app/lib/detail-page/oracle-view"
import type { AboutCard } from "@/app/lib/borrow-detail/types"
import { marketHref } from "@/app/lib/market-address/book"
import { normalizeBorrowTokenSymbol } from "@/app/lib/borrow-market-rows"

const RiskSection = dynamic(
  () => import("@/app/borrow/_detail/pool-sections/RiskSection").then((mod) => mod.RiskSection),
  { ssr: false },
)
const LoopAnalyticsStack = dynamic(() => import("./loop-analytics-stack").then((mod) => mod.LoopAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})

/** The Sandbox's read of a Loop market's debt Spoke (`sandbox-data/snapshot-resolver.ts`); other networks never call it. */
const SANDBOX_DEBT_SPOKE = makeFunctionReference<
  "query",
  { slug: string },
  { name: string; loopBorrowedUsd: number; borrowedUsd: number; drawCapUsd: number; utilizationPct: number; loopMarkets: string[] } | null
>("loop:debtSpokeBySlug")

export function MarketDetailClient({ detail: served }: { detail: LoopMarketDetail }) {
  const sandbox = useIsSandbox()
  const liveSpoke = useFastQuery(SANDBOX_DEBT_SPOKE, sandbox ? { slug: served.market.poolSlug } : "skip")
  const detail = React.useMemo<LoopMarketDetail>(
    () =>
      liveSpoke
        ? {
            ...served,
            debtSpoke: {
              name: liveSpoke.name,
              marketBorrowedUsd: liveSpoke.loopBorrowedUsd,
              borrowedUsd: liveSpoke.borrowedUsd,
              drawCapUsd: liveSpoke.drawCapUsd,
              utilizationPct: liveSpoke.utilizationPct,
              loopMarkets: liveSpoke.loopMarkets,
            },
          }
        : served,
    [liveSpoke, served],
  )
  const session = useLoopSessionContextOptional()
  const { walletAddress = "" } = React.useContext(AvanaIdentityContext) ?? {}
  const { t } = useTranslation()
  const marketId = detail.id
  const about = React.useMemo(() => {
    const base: AboutCard = detail.pool?.about ?? { description: "", stats: [], history: [] }
    const governance = base.governanceParameters
    return {
      ...base,
      description: loopAboutDescription(detail.market, t),
      // A loop borrows through its Loop Spoke, whose Draw cap the Debt section shows: the pool's own Borrow capacity ($10.00M beside a $16.03M Draw cap) is not this loop's limit, so the page names one figure.
      ...(governance && detail.debtSpoke
        ? {
            governanceParameters: {
              ...governance,
              parameters: governance.parameters.filter((parameter) => parameter.id !== "borrowCapacity"),
            },
          }
        : {}),
    }
  }, [detail.debtSpoke, detail.market, detail.pool?.about, t])
  // Key Statistics read the page's own figures: "$3.33M", never "$3.3M".
  const exact = useExactCompact()
  const keyStatistics = React.useMemo(() => buildLoopKeyStatistics(detail, t, exact), [exact, detail, t])
  const hookUrl = explorerAddressUrl(useActiveChainExplorerBase(), detail.market.hook)
  const hookRows = keyStatistics.hook.map((row) => (row.id === "hook" && hookUrl ? { ...row, href: hookUrl } : row))

  React.useEffect(() => {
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
  const ownMarketId = session?.positions.find((position) => position.marketSlug === detail.market.poolSlug)?.marketId
  const ownSlug = detail.bands.find((band) => band.marketId === ownMarketId)?.slug
  // The pair as the Loop list and the title name it ("WETH / USDT", never "ETH / USDT").
  const token0Symbol = normalizeBorrowTokenSymbol(detail.market.token0.symbol)
  const token1Symbol = normalizeBorrowTokenSymbol(detail.market.token1.symbol)

  return (
    <DetailPageFrame
      crumbLabel={t("Leverage")}
      crumbHref="/leverage"
      name={translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)}
      identity={<MarketHeroIdentity detail={detail} className="pb-0" />}
      crumbLinks={<MarketHeroLinks detail={detail} />}
      sidebar={
        <DetailSidebarSession>
          <MarketSidebar detail={detail} />
        </DetailSidebarSession>
      }
      mobileBar={
        <DetailMobileActions
          product="loop"
          href={(kind) => actionPagePath("loop", kind, { market: marketId, return: marketHref("loop", marketId) })}
        />
      }
    >
      {/* About comes right under the chart, as on Lend and Borrow; the figures are in Key Statistics after it. */}
      <MarketHero detail={detail} hideIdentity className="mb-12" />

      <AboutNewsSection
        collateralRiskPct={collateralRiskPctOf(detail.pool?.risk)}
        aboutTemplate={{
          kind: "loop",
          pair: detail.hero.name,
          venue: [detail.hero.venue ?? "Uniswap v4", detail.hero.feeTier && detail.hero.feeTier !== "Full range" ? t(detail.hero.feeTier) : null].filter(Boolean).join(" · "),
          debt: detail.market.debt.symbol,
        }}
        // The app's price for each token and the market's own chain, as the Borrow pages pass them: one ETH price and one feed (Chainlink ETH / USD) for the same asset.
        afterParameters={<DetailOracle scope="loop" slug={detail.market.poolSlug} symbol={token0Symbol} pairSymbol={token1Symbol} priceUsd={null} chain={chainName(detail.market.chainId) ?? detail.pool?.hero.chain} loanSymbol={detail.market.debt.symbol} />}
        about={about}
        aboutLinks={{ xUrl: detail.pool?.hero.xUrl }}
        aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
        compactAboutTitle
        newsImageUrl={detail.hero.visuals[0]?.iconUrl ?? detail.hero.visuals[1]?.iconUrl ?? undefined}
        newsImageLabel={detail.hero.name}
        afterAbout={
          <>
            {/* One Key Statistics, as on Lend and Borrow: four top-row figures, then the fees and the pool's
                hook in one card. The debt asset has its own section under it. */}
            <KeyStatisticsPanel
              testId="loop-key-statistics"
              hero={keyStatistics.hero}
              groups={[
                { id: "fees", label: t("Fees"), rows: keyStatistics.fees },
                // What the pool's hook is and does; on a chain its name opens the contract.
                { id: "hook", label: t("Uniswap v4 hook"), rows: hookRows },
              ]}
            />
            {/* The debt in its own section, like the Collateral one under it, its figures drawn big:
                this market's borrowed, then its Loop Spoke's borrowed, draw cap, utilization and room, and the borrow
                APY. Borrow APY shows only here. */}
            {keyStatistics.debt.length > 0 ? (
              <section aria-label={t("Debt")} className="space-y-6" data-testid="loop-debt-section">
                <h2 className={SECTION_TITLE_CLASS}>
                  {detail.market.debt.symbol} {t("Debt")}
                </h2>
                <KeyStatsHeroRow stats={keyStatistics.debt} />
              </section>
            ) : null}
            <CollateralBandsSection
              bands={detail.bands}
              token0Symbol={token0Symbol}
              token1Symbol={token1Symbol}
              ownSlug={ownSlug}
              // Key Statistics cover every band (Total Deposits $7.42M); this section shows one ($4.6M), so it says so, as on the Borrow pool page. Every band carries the market's own Max LTV (73%).
              keyStatisticsAddBands
              liquidationBonusRange={
                about.governanceParameters?.parameters.find((parameter) => parameter.id === "liquidationPenalty")?.value
              }
            />
            {detail.pool ? <RiskSection detail={detail.pool} /> : null}
          </>
        }
        className="pt-0"
      />

      <section aria-label={t("Leverage market analytics")} className={detailAnalyticsSectionClass}>
        <DeferredDetailContent className={detailAnalyticsStackClass}>
          <LoopAnalyticsStack detail={detail} seedRows={seedRows} sessionRows={sessionRows} />
        </DeferredDetailContent>
      </section>
    </DetailPageFrame>
  )
}
