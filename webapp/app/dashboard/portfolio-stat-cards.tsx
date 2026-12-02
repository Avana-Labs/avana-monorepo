"use client"

/**
 * Dashboard summary section: a personalized greeting with an eye (numbers) toggle over
 * three stat cards — Wallet Balance (live from Convex), Net Value, and Net
 * APY. Cards live in a snap-scroll carousel: on desktop the row fits (arrows
 * hide themselves), on mobile the row overflows and arrows appear.
 */

import { useMemo, useState, type PointerEvent } from "react"
import { useConvexAuth, useQuery } from "convex/react"
import { cn } from "@/lib/utils"
import { CarouselArrowButtons, useOverflowCarousel } from "@/app/components/carousel-arrow-buttons"
import { Eye, EyeOff } from "@/app/components/icons"
import { HIGHLIGHT_CARD_CLASS } from "@/app/components/card-surface-tokens"
import { hasConvexClient } from "@/app/lib/convex/has-convex-client"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { formatPercent } from "@/app/lib/format"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useAvanaIdentity } from "@/app/lib/avana-session/avana-sessions-provider"
import { formatAskAIGreeting } from "@/app/lib/ask-ai/greeting"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { api } from "@/convex/_generated/api"
import { DashboardQuickActions, type DashboardQuickActionsTab } from "./dashboard-quick-actions"
import { useDashboardPortfolioSummary } from "./use-dashboard-portfolio-summary"

const MASK = "••••"
const DASH = "—"

const GRAPH_WIDTH = 396
const GRAPH_HEIGHT = 72
const GRAPH_PADDING_Y = 8
const TONE_UP = "#58d89a"
const TONE_DOWN = "#f0444c"

type StatCard = {
  key: string
  label: string
  value: string
  maskable: boolean
  isPositive: boolean
  /** Formats one history point for the hover readout. */
  formatPoint: (value: number) => string
  /** The metric's history, oldest first. No portfolio history series exists yet. */
  series?: readonly number[]
}

/** A sparkline needs at least two distinct values; a flat or missing series draws nothing. */
export function hasSparkline(series: readonly number[] | undefined): series is readonly number[] {
  return new Set(series ?? []).size >= 2
}

/**
 * The three "Your Dashboard" cards from useDashboardPortfolioSummary:
 *  - Wallet Balance — wallet-accessible funds (liquid wallet rows plus returned available product balances).
 *  - Net Value — live-priced productBalances aggregate (wallet + lend + borrow).
 *  - Net APY — equity-weighted blend of live Lend / Borrow session Net APYs; a dash without a position.
 * No fabricated deltas or history: a card draws a sparkline only from a real series (none yet).
 */
function useStatCards(): StatCard[] {
  const { walletId } = useAvanaIdentity()
  const { netValueUsd, netApyPct, hasNetApy, walletBalanceUsd } = useDashboardPortfolioSummary(walletId)
  const { summary } = useCurrency()

  return [
    {
      key: "wallet-balance",
      label: "Wallet Balance",
      value: summary(walletBalanceUsd),
      maskable: true,
      isPositive: true,
      formatPoint: summary,
    },
    {
      key: "net-value",
      label: "Net Value",
      value: summary(netValueUsd),
      maskable: true,
      isPositive: netValueUsd >= 0,
      formatPoint: summary,
    },
    {
      key: "net-apy",
      label: "Net APY",
      value: hasNetApy ? formatPercent(netApyPct) : DASH,
      maskable: false,
      isPositive: netApyPct >= 0,
      formatPoint: formatPercent,
    },
  ]
}

function StatCardHeading({ card, value }: { card: StatCard; value: string }) {
  const { t } = useTranslation()
  return (
    <>
      <div className="text-[13px] text-muted-foreground dark:text-white/48">{t(card.label)}</div>
      <div className="mt-2 font-data text-[clamp(1.15rem,1.25vw,1.5rem)] font-medium leading-none tracking-[-0.02em] text-foreground">
        {value}
      </div>
    </>
  )
}

function StatCardView({ card }: { card: StatCard }) {
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const value = card.maskable && !showDollarAmounts ? MASK : card.value

  // Without a history the card is just its label and number.
  if (!hasSparkline(card.series)) {
    return (
      <div className={cn(HIGHLIGHT_CARD_CLASS, "w-full px-6 py-5")}>
        <StatCardHeading card={card} value={value} />
      </div>
    )
  }
  return <StatCardWithSparkline card={card} series={card.series} value={value} />
}

function StatCardWithSparkline({ card, series, value }: { card: StatCard; series: readonly number[]; value: string }) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const [hover, setHover] = useState<{ index: number; left: number } | null>(null)

  const { points, path } = useMemo(() => {
    const min = Math.min(...series)
    const range = Math.max(...series) - min || 1
    const inner = GRAPH_HEIGHT - GRAPH_PADDING_Y * 2
    const step = series.length > 1 ? GRAPH_WIDTH / (series.length - 1) : 0
    const pts = series.map((v, i) => ({ x: i * step, y: GRAPH_PADDING_Y + (1 - (v - min) / range) * inner }))
    const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(3)},${p.y.toFixed(3)}`).join("")
    return { points: pts, path: d }
  }, [series])

  const color = card.isPositive ? TONE_UP : TONE_DOWN
  const active = hover ? points[hover.index] : null

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
    const index = Math.round(ratio * (series.length - 1))
    const left = Math.max(84, Math.min(bounds.width - 84, event.clientX - bounds.left))
    setHover({ index, left })
  }

  return (
    <div
      className={cn(HIGHLIGHT_CARD_CLASS, "h-[176px] w-full")}
      onPointerMove={handleMove}
      onPointerLeave={() => setHover(null)}
    >
      <div className="absolute inset-x-6 top-5 z-10">
        <StatCardHeading card={card} value={value} />
      </div>

      {active && hover ? (
        <div
          className="pointer-events-none absolute top-[10px] z-30 w-[168px] -translate-x-1/2 rounded-radius-sm border border-border bg-card/95 px-2.5 py-2 text-foreground shadow-md backdrop-blur-sm dark:border-white/15 dark:bg-[#1b1b1c]/95"
          style={{ left: hover.left }}
        >
          <div className="flex items-center justify-between gap-2 text-[10px]">
            <span className="flex items-center gap-1.5 text-foreground">
              <span className="size-2 rounded-full" style={{ backgroundColor: color }} />
              {t(card.label)}
            </span>
            <span className="font-medium text-foreground">
              {card.maskable && !showDollarAmounts ? MASK : card.formatPoint(series[hover.index] ?? 0)}
            </span>
          </div>
        </div>
      ) : null}

      <div className="pointer-events-none absolute inset-x-4 bottom-3 top-[98px]">
        {active ? (
          <>
            <span
              className="absolute bottom-0 top-0 z-10 w-px bg-foreground/15"
              style={{ left: `${(active.x / GRAPH_WIDTH) * 100}%` }}
            />
            <span
              className="absolute z-20 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#1c1c1d] ring-1 ring-white/15"
              style={{ left: `${(active.x / GRAPH_WIDTH) * 100}%`, top: `${(active.y / GRAPH_HEIGHT) * 100}%` }}
            >
              <span
                className="absolute left-1/2 top-1/2 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                style={{ backgroundColor: color }}
              />
            </span>
          </>
        ) : null}
        <svg viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`} preserveAspectRatio="none" className="h-full w-full">
          <path
            d={path}
            fill="transparent"
            stroke={color}
            strokeWidth="1.25"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      </div>
    </div>
  )
}

type PortfolioStatCardsProps = { activeTab?: DashboardQuickActionsTab }

export function PortfolioStatCards(props: PortfolioStatCardsProps) {
  // The local fallback session is intentionally rendered while Convex authenticates. Keep
  // auth-required profile queries out of that fallback tree; Convex treats them as real
  // requests and surfaces UNAUTHENTICATED as a runtime error.
  if (!hasConvexClient) return <PortfolioStatCardsView {...props} walletProfile={null} />
  return <PortfolioStatCardsWithConvex {...props} />
}

function PortfolioStatCardsWithConvex({ activeTab }: PortfolioStatCardsProps) {
  const { isAuthenticated } = useConvexAuth()
  const { walletId } = useAvanaIdentity()
  const walletProfile = useQuery(api.wallet.profiles.getMine, isAuthenticated && walletId ? {} : "skip") as
    { preferences?: { name?: string } } | null | undefined

  return <PortfolioStatCardsView activeTab={activeTab} walletProfile={walletProfile} />
}

function PortfolioStatCardsView({
  activeTab,
  walletProfile,
}: PortfolioStatCardsProps & {
  walletProfile: { preferences?: { name?: string } } | null | undefined
}) {
  const { t } = useTranslation()
  const { showDollarAmounts, setShowDollarAmounts } = useAmountDisplayPreferences()
  const { scrollerRef, canPrev, canNext, scrollByCard } = useOverflowCarousel()
  const displayName = walletProfile?.preferences?.name ?? null
  // A guest (no wallet connected) gets a neutral greeting, never "Welcome back".
  const guest = useTransactAccess() === "guest"
  // Freeze the clock on mount; recompute only when the display name arrives from Convex.
  const [greetingNow] = useState(() => new Date())
  const greeting = useMemo(
    () => formatAskAIGreeting(displayName, greetingNow, { guest }),
    [displayName, greetingNow, guest],
  )

  const cards = useStatCards()

  return (
    <div>
      <div className="mb-5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* The greeting is the page's heading. */}
          <h1 className="truncate text-[22px] font-medium leading-none tracking-[-0.01em] text-foreground md:text-[24px]">
            {greeting}
          </h1>
          <button
            type="button"
            onClick={() => setShowDollarAmounts(!showDollarAmounts)}
            aria-label={showDollarAmounts ? t("Hide Numbers") : t("Show Numbers")}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {showDollarAmounts ? <Eye className="size-[22px]" /> : <EyeOff className="size-[22px]" />}
          </button>
        </div>
        {/* Desktop-only quick actions — mobile shows them above the rewards summary instead. */}
        <div className="hidden lg:block">
          <DashboardQuickActions activeTab={activeTab} />
        </div>
        {canPrev || canNext ? (
          <div className="lg:hidden">
            <CarouselArrowButtons
              canPrev={canPrev}
              canNext={canNext}
              onPrev={() => scrollByCard(-1)}
              onNext={() => scrollByCard(1)}
              prevLabel={t("Previous")}
              nextLabel={t("Next")}
            />
          </div>
        ) : null}
      </div>

      <div className="overflow-hidden">
        <div
          ref={scrollerRef}
          tabIndex={canPrev || canNext ? 0 : undefined}
          className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring overflow-x-auto pb-1 [scrollbar-width:none] snap-x snap-mandatory [&::-webkit-scrollbar]:hidden"
        >
          <ul className="flex w-full gap-3">
            {cards.map((card) => (
              <li
                key={card.key}
                data-carousel-card
                className="w-[min(320px,88%)] shrink-0 snap-start sm:w-[calc((100%-0.75rem)/2)] lg:w-[calc((100%-1.5rem)/3)]"
              >
                <StatCardView card={card} />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
