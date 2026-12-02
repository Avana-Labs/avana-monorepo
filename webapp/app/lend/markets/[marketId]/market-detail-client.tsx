"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import Link from "next/link"
import { ActionIcon } from "@/app/components/action-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { QuickStatsGrid } from "@/app/borrow/_detail/pool-sections"
import { normalizeGovernanceParameters } from "@/app/borrow/_detail/lib/governance-parameters"
import { LendHero, LendHeroIdentity, LendSidebar } from "@/app/lend/_detail"
import { useLendSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { AvanaIdentityContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { LendMarketDetail } from "@/app/lib/lend-detail"
import { mapBorrowTxRow, mapLendSessionRows } from "@/app/lib/detail-page/transaction-history"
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
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"

const RiskSection = dynamic(
  () => import("@/app/borrow/_detail/pool-sections/RiskSection").then((mod) => mod.RiskSection),
  { ssr: false },
)
const InterestRateModelCard = dynamic(
  () => import("@/app/borrow/_detail/asset-sections/InterestRateModelCard").then((mod) => mod.InterestRateModelCard),
  { ssr: false },
)
const LendAnalyticsStack = dynamic(() => import("./lend-analytics-stack").then((mod) => mod.LendAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})

type Props = {
  detail: LendMarketDetail
}

/** Map a wallet's own lend actions into detail transaction rows. */
function mapSessionRows(
  history: NonNullable<ReturnType<typeof useLendSessionContextOptional>>["transactionHistory"],
  marketId: string,
  assetSymbol: string,
  priceUsd?: number,
  walletAddress?: string,
) {
  return mapLendSessionRows(history, marketId, assetSymbol, priceUsd, walletAddress)
}

export function LendMarketDetailClient({ detail }: Props) {
  const session = useLendSessionContextOptional()
  const { walletAddress } = React.useContext(AvanaIdentityContext) ?? {}
  const { t } = useTranslation()
  const marketId = detail.row.marketId

  // One price on the page: the live token price the table row and Key Statistics read, unrounded (parsing the
  // formatted Price stat would hand the oracle section a rounded figure).
  const priceFor = useCanonicalPriceFor()
  const livePriceUsd = priceFor(detail.hero.symbol)
  const priceUsd = React.useMemo(() => {
    if (livePriceUsd !== undefined && Number.isFinite(livePriceUsd) && livePriceUsd > 0) return livePriceUsd
    const priceStat = detail.quickStats.find((stat) => stat.id === "price")
    if (!priceStat?.value) return undefined
    const parsed = Number(priceStat.value.replace(/[^0-9.]/g, ""))
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
  }, [detail.quickStats, livePriceUsd])

  // A Lend page is for suppliers: Price, Available Liquidity, Supply APY and Deposit capacity. Borrow APY, rewards,
  // reserve factor and the collateral parameters belong to the Borrow side, so they are not shown here.
  const supplierDetail = React.useMemo(() => {
    const keep = new Set(["price", "available", "supplyApy"])
    const stats = detail.quickStats.filter((stat) => keep.has(stat.id))
    const capacity = normalizeGovernanceParameters(detail.about)?.parameters.find((p) => p.id === "depositCapacity")
    if (capacity?.value && capacity.value !== "—") {
      stats.push({ id: "depositCapacity", label: "Deposit capacity", value: capacity.value })
    }
    return { ...detail, quickStats: stats }
  }, [detail])

  const sessionRows = React.useMemo(
    () => mapSessionRows(session?.transactionHistory ?? [], marketId, detail.hero.symbol, priceUsd, walletAddress),
    [detail.hero.symbol, marketId, priceUsd, session?.transactionHistory, walletAddress],
  )
  const seedRows = React.useMemo(() => detail.transactions.map(mapBorrowTxRow), [detail.transactions])

  return (
    <div className="bg-background">
      <main className="pb-24 pt-12 md:pb-12 md:pt-14">
        <div className="container mx-auto px-4">
          <DetailPageWidth>
            <nav
              aria-label={t("Breadcrumb")}
              className="mb-4 flex items-center gap-1.5 text-[15px] text-muted-foreground md:text-[16px]"
            >
              <Link href="/lend" transitionTypes={[NAV_BACK]} className="transition-colors hover:text-foreground">
                {t("Earn")}
              </Link>
              <span aria-hidden className="font-normal text-muted-foreground">
                ›
              </span>
              <span className="font-normal text-foreground">{detail.hero.name}</span>
            </nav>

            <div className="grid lg:grid-cols-[minmax(0,1fr)_360px] lg:grid-rows-[auto_1fr] lg:gap-x-20">
            <div className="min-w-0 border-b border-border pb-5 lg:col-span-2">
              <LendHeroIdentity detail={detail} className="pb-0" />
            </div>

            <div className="min-w-0 lg:col-start-1 lg:row-start-2">
              <LendHero detail={detail} hideIdentity className="mb-12" />

              <AboutNewsSection
                afterParameters={<DetailOracle scope="lend" slug={marketId} symbol={detail.hero.symbol} priceUsd={priceUsd} />}
                beforeGovernance={
                  <DeferredDetailContent>
                    <InterestRateModelCard
                      utilizationPct={detail.utilizationPct}
                      borrowAprPct={detail.borrowAprPct}
                      protocolParameters={detail.protocolParameters}
                      borrowedUsd={detail.supplyBorrow.borrowed.aggregate ?? detail.supplyBorrow.borrowed.points.at(-1)?.v}
                      suppliedUsd={detail.supplyBorrow.supplied.aggregate ?? detail.supplyBorrow.supplied.points.at(-1)?.v}
                    />
                  </DeferredDetailContent>
                }
                about={detail.about}
                aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
                compactAboutTitle
                newsImageUrl={detail.hero.visual.iconUrl ?? undefined}
                newsImageLabel={detail.hero.symbol}
                capUnit={detail.hero.symbol}
                mediaVariant="icon"
                afterAbout={
                  <>
                    <section aria-label={t("Key Statistics")} className="space-y-6">
                      <h2 className="text-[22px] font-normal leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
                        {t("Key Statistics")}
                      </h2>
                      <QuickStatsGrid detail={supplierDetail} product="lend" />
                    </section>
                    <DeferredDetailContent>
                      <RiskSection detail={detail} />
                    </DeferredDetailContent>
                  </>
                }
                hideParameters
                className="pt-0"
              />

              <section aria-label={t("Lend market analytics")} className={detailAnalyticsSectionClass}>
                <DeferredDetailContent className={detailAnalyticsStackClass}>
                  <LendAnalyticsStack
                    detail={detail}
                    seedRows={seedRows}
                    sessionRows={sessionRows}
                    marketId={marketId}
                  />
                </DeferredDetailContent>
              </section>
            </div>

            <aside className="hidden lg:col-start-2 lg:row-start-2 lg:block lg:self-start">
              <div>
              <DetailSidebarSession>
              <LendSidebar detail={detail} />
              </DetailSidebarSession>
              </div>
            </aside>
            </div>
          </DetailPageWidth>
        </div>
      </main>

      <MobileDetailActionBar className="grid grid-cols-2 gap-3">
        <Link
          href={actionPagePath("lend", "deposit", { market: marketId, return: `/lend/markets/${marketId}` })}
          className={primaryCtaClass({ size: "compact", className: "gap-2.5 font-normal [&_svg]:size-5" })}
        >
          <ActionIcon label="Deposit" />
          {t("Deposit")}
        </Link>
        <Link
          href={actionPagePath("lend", "withdraw", { market: marketId, return: `/lend/markets/${marketId}` })}
          className={secondaryCtaClass({ size: "compact", className: "gap-2.5 font-normal [&_svg]:size-5" })}
        >
          <ActionIcon label="Withdraw" />
          {t("Withdraw")}
        </Link>
      </MobileDetailActionBar>
    </div>
  )
}
