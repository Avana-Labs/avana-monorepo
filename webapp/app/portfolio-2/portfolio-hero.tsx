"use client"

import { useEffect, useMemo, useState, type ReactNode } from "react"
import { safeReadParsed, safeSetItem } from "@/app/lib/safe-local-storage"
import { useConvexAuth } from "convex/react"
import { isAddress } from "viem"
import { WalletAvatar } from "@/app/components/wallet-avatar"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { MarketHeroChart } from "@/app/components/charts/market-hero-chart"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { FitText } from "@/app/lib/ui/fit-text"
import { api } from "@/convex/_generated/api"
import { useTabRead } from "@/app/lib/convex/tab-state"
import { cn } from "@/lib/utils"
import { Skeleton, SkeletonText } from "@/components/ui/skeleton"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { heroGreeting, heroGreetingPick, shortGreeting } from "./chart/hero-greeting"
import { portfolioChartFeed } from "./chart/portfolio-feed"
import { PortfolioLineChart, type PortfolioChartLine } from "./chart/portfolio-line-chart"
import { formatChartValue } from "@/app/components/charts/format"
import { HERO_CHART_TONES } from "@/app/components/charts/hero-chart-style"
import { CHART_RANGE_OPTIONS, type ChartRangeOption } from "@/app/components/charts/types"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import type { PortfolioSeries } from "./chart/portfolio-history"

export type PortfolioFigures = {
  netValueUsd: number
  netApyPct: number | null
  suppliedUsd: number
  suppliedApyPct: number | null
  borrowedUsd: number
  borrowedCaption: string | null
  lowestHealthFactor: number | null
  /** Where the lowest health factor is ("Aerodrome Slipstream", "Stable Loop · USDC/USDT"). */
  lowestHealthWhere: string | null
  availableToBorrowUsd: number
  spokeCount: number
  pledgedUsd?: number
  stakedUsd?: number
  lpBorrowUsd?: number
  walletUsd?: number
  loopUsd?: number
}

/** The wallet's chosen name, and whether it is still being read (the greeting waits for it, never adds it later). */
type DisplayName = { name: string | null; loading: boolean }
const NO_NAME: DisplayName = { name: null, loading: false }

function useDisplayName(): DisplayName {
  if (!hasConvexClient) return NO_NAME
  return useDisplayNameWithConvex()
}

const nameKey = (wallet: string) => `avana:profile-name:v1:${wallet.toLowerCase()}`

function useDisplayNameWithConvex(): DisplayName {
  const { isAuthenticated, isLoading } = useConvexAuth()
  const { walletId } = useAvanaIdentity()
  const asked = isAuthenticated && Boolean(walletId)
  const profile = useTabRead(api.wallet.profiles.getMine, asked ? {} : "skip") as
    { preferences?: { name?: string } } | null | undefined
  const loaded = asked && profile !== undefined
  const name = profile?.preferences?.name ?? null
  // The name this device last read paints at once after a refresh; the live read then replaces it.
  const hydrated = useHydrated()
  const kept = useMemo(
    () =>
      hydrated && walletId
        ? safeReadParsed<{ name: string | null } | null>(
            nameKey(walletId),
            (raw) => {
              const value: unknown = JSON.parse(raw)
              return { name: typeof value === "string" && value ? value : null }
            },
            () => null,
          )
        : null,
    [hydrated, walletId],
  )
  useEffect(() => {
    if (loaded && walletId) safeSetItem(nameKey(walletId), JSON.stringify(name))
  }, [loaded, name, walletId])
  if (loaded) return { name, loading: false }
  if (kept) return { name: kept.name, loading: false }
  return { name: null, loading: isLoading || asked }
}

/** The Portfolio chart's plot height inside its card. */
const PORTFOLIO_CHART_HEIGHT = 220

export function PortfolioGreeting({ pending = false, className }: { pending?: boolean; className?: string }) {
  const { t } = useTranslation()
  const guest = useTransactAccess() === "guest"
  const displayName = useDisplayName()
  const [greetingNow] = useState(() => new Date())
  // A guest has no wallet, so the greeting never carries a name.
  const hydrated = useHydrated()
  const greeting = useMemo(
    () => (hydrated ? heroGreeting(guest ? null : displayName.name, greetingNow, t, heroGreetingPick()) : "\u00a0"),
    [displayName.name, greetingNow, guest, hydrated, t],
  )
  const waiting = pending || (!guest && displayName.loading)
  // The header account's own mark: the Sandbox's wallet, or the signed-in one; a guest has none.
  const { walletId } = useAvanaIdentity()
  const sandbox = useIsSandbox()
  const avatar = guest ? null : sandbox ? SANDBOX_WALLET_ADDRESS : walletId && isAddress(walletId) ? walletId : null
  return (
    <h1
      className={cn(
        "flex min-w-0 items-center gap-3 text-[20px] font-normal leading-7 text-foreground md:text-[22px]",
        className,
      )}
      data-testid="portfolio2-greeting"
    >
      {avatar && hydrated ? <WalletAvatar address={avatar} className="size-7 md:size-8" /> : null}
      {/* The server does not know the visitor's clock, so until hydration the bar holds no words at all (never "Good afternoon" in the page then "Good morning"); after it, the visitor's own greeting sizes it. */}
      {waiting || !hydrated ? (
        hydrated ? (
          <SkeletonText>{greeting}</SkeletonText>
        ) : (
          <Skeleton className="inline-block h-[0.9em] w-[8em] rounded-xs align-[-0.1em]" />
        )
      ) : (
        <span className="min-w-0 flex-1">
          <FitText text={greeting} short={(guest ? null : shortGreeting(displayName.name, t)) ?? greeting} />
        </span>
      )}
    </h1>
  )
}

/** The chart's lines, in the legend's order: the balance, what is borrowed, and the lowest health factor. */
const LINE_COLORS = {
  netValue: HERO_CHART_TONES.positive.stroke,
  borrowed: "#E8870E",
  healthFactor: "#16A34A",
} as const

/** The Portfolio's top: the balance with the Overview under it on the left, and one chart in a card on the right with the balance, Borrowed and the health factor on it. */
export function PortfolioHero({
  figures,
  history,
  historyPending = false,
  figuresPending = false,
  overview,
}: {
  figures: PortfolioFigures
  /** The Overview rows, under the balance. */
  overview?: ReactNode
  history: PortfolioSeries
  /** Some part of the figures is still being read and this device has no copy: gray pills, never a partial sum. */
  figuresPending?: boolean
  historyPending?: boolean
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const pending = figuresPending || historyPending
  // The line ends at now, never at the moment the page opened: it moves on every minute.
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const feeds = useMemo(() => {
    const feed = (line: keyof PortfolioSeries, today: number | null, valueFormat: "usd" | "ratio") =>
      portfolioChartFeed({ history: history[line] ?? [], today, valueFormat, nowMs })
    return {
      netValue: feed("netValue", figures.netValueUsd, "usd"),
      borrowed: feed("borrowed", figures.borrowedUsd, "usd"),
      // No debt, no health factor: the line is only drawn where there was a loan.
      healthFactor: feed("healthFactor", figures.borrowedUsd > 0 ? figures.lowestHealthFactor : null, "ratio"),
    }
  }, [figures.borrowedUsd, figures.lowestHealthFactor, figures.netValueUsd, history, nowMs])

  // Each range's lines are built once, so a hover (which re-renders the balance) never hands the chart new data.
  const linesByRange = useMemo(() => {
    const usd = (value: number) => formatChartValue("usd", value)
    const linesFor = (range: ChartRangeOption): PortfolioChartLine[] => [
      { id: "netValue", label: t("Balance"), color: LINE_COLORS.netValue, points: feeds.netValue.rangeData[range], scale: "usd", area: true, format: usd },
      { id: "borrowed", label: t("Borrowed"), color: LINE_COLORS.borrowed, points: feeds.borrowed.rangeData[range], scale: "usd", format: usd },
      {
        id: "healthFactor",
        label: t("Health Factor"),
        color: LINE_COLORS.healthFactor,
        points: feeds.healthFactor.rangeData[range].filter((point) => point.value > 0),
        scale: "ratio",
        format: (value) => formatHealthFactor(value),
      },
    ]
    return Object.fromEntries(CHART_RANGE_OPTIONS.map((range) => [range, linesFor(range)])) as Record<ChartRangeOption, PortfolioChartLine[]>
  }, [feeds, t])

  return (
    <section>
      <div aria-busy={pending || undefined} data-testid="portfolio2-hero-chart">
        <MarketHeroChart
          feed={feeds.netValue}
          defaultRange="1D"
          showEmptyRanges
          showMeta={false}
          // A loading frame until the history is in, never a flat line at today's figure.
          loading={pending}
          loadingLook="skeleton"
          valuePending={figuresPending}
          hideValue={!showDollarAmounts}
          gradientId="portfolio2HeroFill"
          height={PORTFOLIO_CHART_HEIGHT}
          balanceVariant="stat"
          asideLabel={t("Balance")}
          aside={overview ?? <span />}
          renderPlot={({ range, controls, onScrub }) => (
            <PortfolioLineChart
              lines={linesByRange[range]}
              height={PORTFOLIO_CHART_HEIGHT}
              hideValue={!showDollarAmounts}
              controls={controls}
              onScrub={onScrub}
            />
          )}
        />
      </div>
    </section>
  )
}
