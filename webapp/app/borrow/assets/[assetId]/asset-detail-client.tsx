"use client"

import * as React from "react"
import dynamic from "next/dynamic"
import type { AssetDetail } from "@/app/lib/borrow-detail"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { localizeHeroFeeds } from "@/app/lib/chart-feeds"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import {
  DeferredDetailContent,
  DeferredDetailPlaceholder,
  detailAnalyticsSectionClass,
  detailAnalyticsStackClass,
} from "@/app/components/detail-page-primitives"
import { AssetHero, AssetHeroIdentity, AssetHeroLinks } from "@/app/borrow/_detail/asset-sections"
import { QuickStatsGrid } from "@/app/borrow/_detail/pool-sections"
import { withGovernanceParameterView } from "@/app/borrow/_detail/lib/governance-parameters"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame } from "@/app/borrow/_detail/ui/DetailPageFrame"
import { AssetTokenSidebar } from "@/app/borrow/_detail/sidebars"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { AvanaIdentityContext, useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { mapBorrowSessionRows, mapBorrowTxRow } from "@/app/lib/detail-page/transaction-history"
import { cn } from "@/lib/utils"
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

const RiskSection = dynamic(() => import("@/app/borrow/_detail/pool-sections").then((mod) => mod.RiskSection), {
  ssr: false,
  loading: () => <DeferredBlock className="h-[320px]" />,
})
const AssetInterestRateModel = dynamic(
  () =>
    import("@/app/borrow/_detail/asset-sections/InterestRateModelCard").then(
      (mod) =>
        function AssetInterestRateModelCard({ detail }: { detail: AssetDetail }) {
          return <mod.InterestRateModelCard {...mod.interestRateModelFromAssetDetail(detail)} />
        },
    ),
  { ssr: false },
)
const AssetAnalyticsStack = dynamic(() => import("./asset-analytics-stack").then((mod) => mod.AssetAnalyticsStack), {
  ssr: false,
  loading: () => <DeferredDetailPlaceholder />,
})

function DeferredBlock({ className }: { className?: string }) {
  return <div className={cn("rounded-radius-md border border-border bg-surface-raised/60", className)} />
}

type Props = {
  detail: AssetDetail
}

export function AssetDetailClient({ detail: serverDetail }: Props) {
  const { t } = useTranslation()
  // The server built the chart's dates and headline in English: in the viewer's language from the first render.
  const detail = React.useMemo(() => localizeHeroFeeds(serverDetail), [serverDetail])
  const { walletAddress } = React.useContext(AvanaIdentityContext) ?? {}
  const session = useBorrowSessionContextOptional()
  const closeHref = `/borrow/assets/${detail.row.id}`
  // UX19 (Josue, 5 Dec): the identity row names the pool family the asset is borrowed against ("Uniswap v3 Stable"),
  // the name the Borrow list titles its Spoke's section with (its listing name, else its markets' venue, as Sandbox's
  // "Uniswap v3 Stable LPs"), when the asset's own labels carry none.
  const spokeName = React.useMemo(() => {
    const markets = session?.state?.markets
    if (!markets) return null
    for (const market of Object.values(markets)) {
      if (market.spokeId !== detail.row.spokeId) continue
      const name = market.spokeName?.trim() || market.display.venue.split(" · ")[0]?.trim()
      if (name) return name
    }
    return null
  }, [detail.row.spokeId, session?.state?.markets])
  const about = withGovernanceParameterView(detail.about, detail.protocolParameters)
  // A Borrow asset page is for borrowers: Available Liquidity, Borrow APR and Borrow capacity. The price is in Oracle
  // Configuration below; supply APY, rewards, reserve factor and the collateral parameters belong elsewhere.
  const borrowerDetail = React.useMemo(() => {
    const keep = new Set(["available", "borrowApy"])
    const stats = detail.quickStats.filter((stat) => keep.has(stat.id))
    const capacity = about.governanceParameters?.parameters.find((p) => p.id === "borrowCapacity")
    if (capacity?.value && capacity.value !== "—") {
      stats.push({ id: "borrowCapacity", label: "Borrow capacity", value: capacity.value })
    }
    return { ...detail, quickStats: stats }
  }, [about, detail])
  const seedRows = React.useMemo(() => detail.transactions.map(mapBorrowTxRow), [detail.transactions])
  const sessionRows = React.useMemo(
    () => mapBorrowSessionRows(session?.transactionHistory ?? [], detail.row.id, detail.hero.symbol, "asset", walletAddress),
    [detail.hero.symbol, detail.row.id, session?.transactionHistory, walletAddress],
  )
  // The frame and the phone bar are the loading shell's too (DetailPageFrame), so the page replaces it in place.
  return (
    <DetailPageFrame
      rootClassName="min-h-screen bg-background text-foreground"
      crumbLabel={t("Borrow")}
      crumbHref="/borrow"
      name={detail.hero.name}
      identity={<AssetHeroIdentity detail={detail} spokeName={spokeName} className="pb-0" />}
      crumbLinks={<AssetHeroLinks detail={detail} />}
      sidebar={
        <DetailSidebarSession>
          <AssetTokenSidebar detail={detail} />
        </DetailSidebarSession>
      }
      stickySidebar
      mobileBar={
        <DetailMobileActions
          product="asset"
          href={(kind) => actionPagePath("borrow", kind, { asset: detail.row.id, return: closeHref })}
        />
      }
    >
      <AssetHero detail={detail} hideIdentity className="mb-12" />

      <AboutNewsSection
        aboutTemplate={{ kind: "asset", name: detail.hero.name, symbol: detail.hero.symbol, chain: detail.hero.chain }}
        afterParameters={<DetailOracle scope="asset" slug={detail.id} symbol={detail.hero.symbol} priceUsd={null} chain={detail.hero.chain} />}
        beforeGovernance={
          <DeferredDetailContent>
            <AssetInterestRateModel detail={detail} />
          </DeferredDetailContent>
        }
        about={about}
        aboutLinks={{ websiteUrl: detail.hero.websiteUrl, xUrl: detail.hero.xUrl }}
        aboutTitle={t("About {name}").replace("{name}", detail.hero.name)}
        compactAboutTitle
        newsImageUrl={detail.hero.visual.iconUrl ?? undefined}
        newsImageLabel={detail.hero.symbol}
        capUnit={detail.hero.symbol}
        mediaVariant="icon"
        afterAbout={
          <>
            <section aria-label={t("Key Statistics")} className="space-y-6">
              <h2 className={SECTION_TITLE_CLASS}>
                {t("Key Statistics")}
              </h2>
              <QuickStatsGrid detail={borrowerDetail} product="borrow" hideRisk />
            </section>
            <DeferredDetailContent>
              <RiskSection detail={detail} />
            </DeferredDetailContent>
          </>
        }
        hideParameters
        className="pt-0"
      />

      <section aria-label={t("Asset analytics")} className={detailAnalyticsSectionClass}>
        <DeferredDetailContent className={detailAnalyticsStackClass}>
          <AssetAnalyticsStack detail={detail} seedRows={seedRows} sessionRows={sessionRows} />
        </DeferredDetailContent>
      </section>
    </DetailPageFrame>
  )
}
