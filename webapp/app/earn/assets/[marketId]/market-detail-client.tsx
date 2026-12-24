"use client"

import { collateralRiskPctOf } from "@/app/lib/detail-page/governance-display"
import * as React from "react"
import dynamic from "next/dynamic"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { DetailSidebarSession } from "@/app/components/action-page/detail-sidebar-session"
import { AboutNewsSection } from "@/app/borrow/_detail/ui"
import { DetailMobileActions, DetailPageFrame } from "@/app/borrow/_detail/ui/DetailPageFrame"
import { QuickStatsGrid } from "@/app/borrow/_detail/pool-sections"
import { normalizeGovernanceParameters } from "@/app/borrow/_detail/lib/governance-parameters"
import { LendHero, LendHeroIdentity, LendHeroLinks, LendSidebar } from "@/app/earn/_detail"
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
} from "@/app/components/detail-page-primitives"
import { DetailOracle } from "@/app/components/detail-page/detail-market-insights"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { withLendRateDetail, withOwnDepositDetail } from "@/app/lib/lend-system/own-deposits"
import { NO_SANDBOX_LEND_FIGURES, SandboxLendFiguresReader } from "@/app/lib/sandbox-mode/sandbox-own-deposits"
import { mainnetFeedFor } from "@/app/lib/sandbox-mode/oracle"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"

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

export function LendMarketDetailClient({ detail: served }: Props) {
  const session = useLendSessionContextOptional()
  const { walletAddress } = React.useContext(AvanaIdentityContext) ?? {}
  const { t } = useTranslation()
  const marketId = served.row.marketId
  const isSandbox = useIsSandbox()
  // Sandbox #24: the market's figures are the server's fixed snapshot; the tab's own deposits are added, so the page
  // states the Earn list's numbers (Deposited, Available Liquidity, Utilization). A chain's figures already hold them.
  // Read by a Sandbox-only child (below): a chain's page may have no Convex client for these queries.
  const [sandboxFigures, setSandboxFigures] = React.useState(NO_SANDBOX_LEND_FIGURES)
  const { own: ownDeposits, rates: sandboxRates } = isSandbox ? sandboxFigures : NO_SANDBOX_LEND_FIGURES
  const ownDeposit = React.useMemo(
    () =>
      ownDeposits
        .filter((deposit) => deposit.marketId.toLowerCase() === marketId.toLowerCase())
        .reduce((sum, deposit) => sum + deposit.amount, 0),
    [marketId, ownDeposits],
  )
  // One price on the page: the live token price the table row and Key Statistics read, unrounded (parsing the
  // formatted Price stat would hand the oracle section a rounded figure).
  const priceFor = useCanonicalPriceFor()
  const livePriceUsd = priceFor(served.hero.symbol)
  // Its Deposit APY at the tab's own rate, as the Earn list and Portfolio state it (X54).
  const rate = sandboxRates.get(marketId.toLowerCase())
  const detail = React.useMemo(
    () => withLendRateDetail(withOwnDepositDetail(served, ownDeposit, livePriceUsd), rate),
    [livePriceUsd, ownDeposit, rate, served],
  )
  const offChainPrice = isSandbox && mainnetFeedFor(detail.hero.symbol, detail.hero.chain).source === "sandbox"
  const priceUsd = React.useMemo(() => {
    if (livePriceUsd !== undefined && Number.isFinite(livePriceUsd) && livePriceUsd > 0) return livePriceUsd
    // Else the market's own price, a number: the Price stat is a printed label, and reading it back as English made
    // a comma-decimal language's "$0,999809" 999,809 (L5, 23 Dec).
    const rowPriceUsd = detail.row.assetPriceUsd
    return Number.isFinite(rowPriceUsd) && rowPriceUsd > 0 ? rowPriceUsd : undefined
  }, [detail.row.assetPriceUsd, livePriceUsd])

  // A Lend page is for suppliers: Price, Available Liquidity, Supply APY and Deposit capacity. Borrow APY, rewards,
  // reserve factor and the collateral parameters belong to the Borrow side, so they are not shown here.
  const supplierDetail = React.useMemo(() => {
    const keep = new Set(["price", "available", "supplyApy"])
    const stats = detail.quickStats.filter((stat) => keep.has(stat.id))
    const capacity = normalizeGovernanceParameters(detail.about)?.parameters.find((p) => p.id === "depositCapacity")
    if (capacity?.value && capacity.value !== "—") {
      stats.push({ id: "depositCapacity", label: "Deposit capacity", value: capacity.value.replace(/^Unlimited .+$/, "Unlimited") })
    }
    return { ...detail, quickStats: stats }
  }, [detail])

  const sessionRows = React.useMemo(
    () => mapSessionRows(session?.transactionHistory ?? [], marketId, detail.hero.symbol, priceUsd, walletAddress),
    [detail.hero.symbol, marketId, priceUsd, session?.transactionHistory, walletAddress],
  )
  const seedRows = React.useMemo(() => detail.transactions.map(mapBorrowTxRow), [detail.transactions])

  const closeHref = `/earn/assets/${marketId}`

  // The frame and the phone bar are the loading shell's too (DetailPageFrame), so the page replaces it in place.
  return (
    <DetailPageFrame
      crumbLabel={t("Earn")}
      crumbHref="/earn"
      name={detail.hero.name}
      identity={<LendHeroIdentity detail={detail} className="pb-0" />}
      crumbLinks={<LendHeroLinks detail={detail} />}
      sidebar={
        <DetailSidebarSession>
          <LendSidebar detail={detail} />
        </DetailSidebarSession>
      }
      mobileBar={
        <DetailMobileActions
          product="lend"
          href={(kind) => actionPagePath("lend", kind, { market: marketId, return: closeHref })}
        />
      }
    >
      {isSandbox ? <SandboxLendFiguresReader onChange={setSandboxFigures} /> : null}
      <LendHero detail={detail} hideIdentity className="mb-12" />

      <AboutNewsSection
        collateralRiskPct={collateralRiskPctOf(detail.risk)}
        aboutTemplate={{
          // The About names the price source the Oracle section shows: a Sandbox token with no recorded mainnet feed is
          // priced by Avana off chain, not by Aave V4's oracle (R1#13, TSLA).
          kind: offChainPrice ? "lendOffChain" : "lend",
          name: detail.hero.name,
          symbol: detail.hero.symbol,
          chain: detail.hero.chain,
        }}
        afterParameters={<DetailOracle scope="lend" slug={marketId} symbol={detail.hero.symbol} priceUsd={priceUsd} chain={detail.hero.chain} />}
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
            <section aria-label={t("Key statistics")} className="space-y-6">
              <h2 className={SECTION_TITLE_CLASS}>
                {t("Key statistics")}
              </h2>
              <QuickStatsGrid detail={supplierDetail} product="lend" />
            </section>
            <DeferredDetailContent>
              {/* The Earn premium is APY points on top of the Deposit APY, not a share of the base rate (E2). */}
              <RiskSection detail={detail} premiumKind="depositYield" />
            </DeferredDetailContent>
          </>
        }
        hideParameters
        className="pt-0"
      />

      <section aria-label={t("Earn market analytics")} className={detailAnalyticsSectionClass}>
        <DeferredDetailContent className={detailAnalyticsStackClass}>
          <LendAnalyticsStack
            detail={detail}
            seedRows={seedRows}
            sessionRows={sessionRows}
            marketId={marketId}
            priceUsd={priceUsd}
            walletAddress={walletAddress}
          />
        </DeferredDetailContent>
      </section>
    </DetailPageFrame>
  )
}
