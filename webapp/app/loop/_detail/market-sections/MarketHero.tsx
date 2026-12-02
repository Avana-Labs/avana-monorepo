"use client"

import * as React from "react"
import { Globe, MessageSquare } from "@/app/components/icons"
import { cn } from "@/lib/utils"
import type { LoopMarketDetail } from "@/app/lib/loop-system/detail"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { emptyHeroFeed } from "@/app/lib/chart-feeds"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { translateLoopMarketTitle } from "@/app/lib/loop-system/market-labels"
import { HeroContractLine } from "@/app/components/hero-contract-line"
import { isSafeHeroLink } from "@/app/borrow/_detail/lib/hero-chart-feeds"
import { openExternal } from "@/app/lib/safe-links"
import { AvanaIdentityContext, useLoopSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import {
  buildWalletPositionFeed,
  hasWalletPosition,
  indexedPositionEvents,
  mergePositionEvents,
} from "@/app/lib/chart-feeds/wallet-position-feed"
import { useWalletMarketActivity } from "@/app/lib/chart-feeds/use-wallet-market-activity"
import { sizedLocalIconSrc } from "@/app/lib/local-asset-icons"
import { usePathname } from "next/navigation"
import { MorphPart, morphKey } from "@/app/components/morph"

type MarketHeroProps = {
  detail: LoopMarketDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
  hideIdentity?: boolean
}

export function MarketHeroIdentity({
  detail,
  leading,
  actions,
  className,
}: {
  detail: LoopMarketDetail
  leading?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}) {
  const { t } = useTranslation()
  const heroMorphKey = morphKey(usePathname() ?? "")
  const contract = detail.hero.contract
  const websiteHref = isSafeHeroLink(detail.hero.explorerUrl)
    ? detail.hero.explorerUrl
    : (contract?.explorerHref ?? null)

  return (
    <header className={cn("pb-5", className)}>
      <div className="flex items-center justify-between gap-6">
        <div className="flex min-w-0 items-center gap-4">
          <div className="relative shrink-0">
            {leading}
            <div className="flex -space-x-2.5">
              <MorphPart morphKey={heroMorphKey} part="icon">
                <TokenAvatar visual={detail.hero.visuals[0]} />
              </MorphPart>
              <MorphPart morphKey={heroMorphKey} part="icon-2">
                <TokenAvatar visual={detail.hero.visuals[1]} />
              </MorphPart>
            </div>
          </div>

          <div className="min-w-0">
            <div className="flex min-w-0 translate-y-1 items-baseline gap-2.5 whitespace-nowrap">
              <MorphPart morphKey={heroMorphKey} part="title">
                <h1 className="min-w-0 truncate text-[24px] font-normal leading-8 tracking-[-0.01em] text-foreground">
                  {translateLoopMarketTitle(t, detail.market.pairLabel, detail.market.debt.symbol)}
                </h1>
              </MorphPart>
            </div>
            <HeroContractLine chainLabel={detail.hero.chain} meta={[detail.hero.venue ?? "", detail.hero.feeTier ?? ""].filter(Boolean)} contract={contract} />
          </div>
        </div>

        <div className="hidden shrink-0 items-center gap-2 self-center pl-5 lg:flex">
          <HeroIcon label={t("Website")} onClick={() => openExternal(websiteHref)}>
            <Globe className="h-[18px] w-[18px]" />
          </HeroIcon>
          <HeroIcon label={t("Share")} onClick={() => navigator.clipboard.writeText(window.location.href)}>
            <MessageSquare className="h-[18px] w-[18px]" />
          </HeroIcon>
          {actions}
        </div>
      </div>
    </header>
  )
}

export function MarketHero(props: MarketHeroProps) {
  // `detail` is the server snapshot from services/convex: the sole public metric source.
  return <MarketHeroView {...props} />
}

function MarketHeroView({ detail, leading, actions, className, hideIdentity = false }: MarketHeroProps) {
  const { t } = useTranslation()
  const session = useLoopSessionContextOptional()
  const { walletId = "" } = React.useContext(AvanaIdentityContext) ?? {}
  const metricTabs = React.useMemo(() => [t("Supplied"), t("Borrowed"), t("Utilization"), t("Your position")], [t])
  const [activeMetricTab, setActiveMetricTab] = React.useState(metricTabs[0])
  React.useEffect(() => {
    setActiveMetricTab(metricTabs[0])
  }, [metricTabs])
  const positionTabOpen = activeMetricTab === metricTabs[3]
  const indexedActivity = useWalletMarketActivity(walletId, positionTabOpen)
  const position = React.useMemo(() => {
    if (!positionTabOpen) return null
    // A position is a pledged NFT of the market's pool (`LoopPosition.marketSlug` is the Borrow pool's slug, not the
    // Loop market's), valued from the chain; it backs every Loop market of that pool.
    const poolSlug = detail.market.poolSlug
    const currentValueUsd = (session?.positions ?? [])
      .filter((entry) => entry.marketSlug === poolSlug)
      .reduce((sum, entry) => sum + entry.collateralValueUsd, 0)
    // History: the pool's indexed pledges, loop steps and unwinds, plus this session's confirmed loops not indexed yet.
    const events = mergePositionEvents(
      indexedPositionEvents(indexedActivity, "loop", poolSlug),
      (session?.transactionHistory ?? [])
        .filter((item) => item.marketId === detail.id && item.status === "success")
        .map((item) => ({
          timestamp: item.timestamp,
          deltaUsd: item.kind === "loop" ? item.amountUsd : -item.amountUsd,
          hash: item.hash,
        })),
    )
    return hasWalletPosition(currentValueUsd, events) ? buildWalletPositionFeed(currentValueUsd, events) : null
  }, [detail.id, detail.market.poolSlug, indexedActivity, positionTabOpen, session?.positions, session?.transactionHistory])
  const feed = React.useMemo(() => {
    const fallback = detail.heroFeed ?? emptyHeroFeed()
    if (positionTabOpen) return position ?? emptyHeroFeed()
    // The market's pool series, the same reads as the Borrow market page.
    if (activeMetricTab === metricTabs[1]) return detail.heroBorrowedFeed ?? emptyHeroFeed()
    if (activeMetricTab === metricTabs[2]) return detail.heroUtilizationFeed ?? emptyHeroFeed("percent")
    return fallback
  }, [
    activeMetricTab,
    detail.heroBorrowedFeed,
    detail.heroFeed,
    detail.heroUtilizationFeed,
    metricTabs,
    position,
    positionTabOpen,
  ])

  return (
    <section className={cn("flex flex-col gap-5", className)} data-testid="market-hero">
      {hideIdentity ? null : <MarketHeroIdentity detail={detail} leading={leading} actions={actions} />}

      <div className="pt-4" data-testid="market-hero-chart-card">
        <MarketHeroChart
          feed={feed}
          defaultRange="1M"
          hideIntradayRange
          gradientId={`loopHeroFill-${detail.id}`}
          height={310}
          showMeta={false}
          metricTabs={metricTabs}
          activeMetricTab={activeMetricTab}
          onMetricTabChange={setActiveMetricTab}
          emptyMessage={positionTabOpen && !position ? t("No position in this market") : undefined}
          balanceVariant="strong"
          balanceClassName="absolute left-0 top-0 z-10 -translate-y-0.5"
        />
      </div>
    </section>
  )
}

function TokenAvatar({ visual }: { visual: LoopMarketDetail["hero"]["visuals"][number] }) {
  return (
    <span
      role="img"
      className={cn("inline-flex size-12 items-center justify-center", visual.textClass)}
      aria-label={visual.symbol}
    >
      {visual.iconUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={sizedLocalIconSrc(visual.iconUrl, 64)}
          alt=""
          className="size-12 object-contain"
          width={48}
          height={48}
          fetchPriority="high"
        />
      ) : (
        <span className="text-[12px] font-medium">{visual.shortLabel}</span>
      )}
    </span>
  )
}

function HeroIcon({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-10 items-center justify-center rounded-full text-foreground/75 transition-colors hover:bg-hover hover:text-foreground md:size-9"
    >
      {children}
    </button>
  )
}
