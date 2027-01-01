"use client"

import Link from "next/link"
import type { ReactNode } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { useAmountDisplayPreferences } from "@/app/components/display-preferences"
import { QUICK_ACTIONS } from "@/app/components/site-chrome/header-actions"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { buildLendBalanceMetrics } from "@/app/dashboard/dashboard-tab-metrics"
import { formatMemberSince, pnlDirection } from "@/app/dashboard/dashboard-wallet-tab"
import { LiveAccruingUsd, blendedAsOfMs } from "@/app/dashboard/live-accrual"
import { bidiFigure } from "@/app/lib/currency/locale-digits"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatApy } from "@/app/lib/format"
import { formatHealthFactor } from "@/app/lib/home-view-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { cn } from "@/lib/utils"
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu"
import { ActionSheetLink } from "@/app/components/action-page/action-sheet-link"
import { MoreHorizontal } from "@/app/components/icons"
import { ROW_MORE_TRIGGER } from "@/app/components/row-more-menu"
import { ROW_MENU_ITEM, ROW_MENU_PANEL } from "@/app/lib/ui/row-menu"
import { Skeleton } from "@/components/ui/skeleton"
import type { PortfolioFigures } from "./portfolio-hero"
import { openDeposits, type usePortfolioLendData } from "./tabs/earn-tab"
import { useWalletHoldings } from "./tabs/use-wallet-holdings"

const MASK = "••••"
const DASH = "—"

type PortfolioAction = { label: string; icon: string; href: string }

const quick = (label: string): PortfolioAction => QUICK_ACTIONS.find((action) => action.label === label)!

/** The greeting line's buttons, one for each kind of user: LP holders, borrowers, lenders. */
const PILL_ACTIONS: readonly PortfolioAction[] = [
  { ...quick("Pledge LP"), label: "Pledge" },
  quick("Borrow"),
  quick("Deposit"),
]

/** Under "···", every other action in product order. Deleverage, Close and Unstake act on one held position, so they stay on its row. */
const MENU_ACTIONS: readonly PortfolioAction[] = [
  quick("Withdraw"),
  quick("Repay"),
  { label: "Remove", icon: "remove", href: actionPagePath("borrow", "remove") },
  { label: "Collect fees", icon: "collect", href: actionPagePath("borrow", "claim") },
  quick("Leverage"),
  quick("Swap"),
  quick("Stake"),
  quick("Rewards"),
]

/** The detail pages' tab at its active look: 32px, 14px medium words on the light gray fill, 8px corners. */
const PILL_CLASS =
  "inline-flex h-8 shrink-0 items-center rounded-radius-control-secondary bg-control-secondary text-[14px] font-medium leading-5 text-foreground outline-none transition-colors hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-brand/40 [&_svg]:size-4 [&_svg]:shrink-0"

/** From lg, on the greeting's line: Pledge, Borrow, Deposit and a menu of the other actions. A phone has its pinned bar instead. */
export function PortfolioActionPills({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <nav className={cn("hidden items-center gap-2 lg:flex", className)} aria-label={t("Quick actions")}>
      {PILL_ACTIONS.map((action) => (
        <Link key={action.label} href={action.href} prefetch={false} className={cn(PILL_CLASS, "px-3")}>
          {t(action.label)}
        </Link>
      ))}
      {/* The tables' own ⋯ (the Borrow page's): its round button, panel, rows and icons. */}
      <DropdownMenuPrimitive.Root modal={false}>
        <DropdownMenuPrimitive.Trigger asChild>
          <button type="button" aria-label={t("More actions")} className={cn(ROW_MORE_TRIGGER, "ms-0")}>
            <MoreHorizontal className="size-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </DropdownMenuPrimitive.Trigger>
        <DropdownMenuPrimitive.Portal>
          <DropdownMenuPrimitive.Content align="end" sideOffset={6} collisionPadding={12} className={ROW_MENU_PANEL}>
            {MENU_ACTIONS.map((action) => (
              <DropdownMenuPrimitive.Item key={action.label} asChild className={ROW_MENU_ITEM}>
                <ActionSheetLink href={action.href}>
                  <ActionIcon label={action.icon} strokeWidth={1.5} />
                  <span className="min-w-0 flex-1">{t(action.label)}</span>
                </ActionSheetLink>
              </DropdownMenuPrimitive.Item>
            ))}
          </DropdownMenuPrimitive.Content>
        </DropdownMenuPrimitive.Portal>
      </DropdownMenuPrimitive.Root>
    </nav>
  )
}

function OverviewRow({
  label,
  value,
  tone = "default",
  pending = false,
}: {
  label: string
  value: ReactNode
  tone?: "positive" | "negative" | "default"
  pending?: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-[13px] leading-5">
      {/* The label is never cut: a long amount shrinks beside it. */}
      <dt className="shrink-0 whitespace-nowrap text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "mb-0 min-w-0 text-right text-foreground",
          tone === "positive" && "text-success",
          tone === "negative" && "text-danger",
        )}
      >
        {pending ? (
          <Skeleton data-testid="portfolio2-overview-pending" className="h-3.5 w-16" />
        ) : typeof value === "string" ? (
          <FitFigure value={value} />
        ) : (
          <span className="block truncate">{value}</span>
        )}
      </dd>
    </div>
  )
}

/** The position at a glance under the balance, spread down the chart card's height: the wallet's P/L, the position's APY, what deposits have earned, the lowest health factor and the first day. */
export function PortfolioOverview({
  walletId,
  figures,
  lend,
  pending = false,
  className,
}: {
  walletId: string
  figures: PortfolioFigures
  lend: ReturnType<typeof usePortfolioLendData>
  /** The page's figures are not all in yet: gray bars, never "$0.00". */
  pending?: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const { showDollarAmounts } = useAmountDisplayPreferences()
  const { summary } = useCurrency()
  const guest = useTransactAccess() === "guest"
  const holdings = useWalletHoldings(walletId)
  const m = (value: string) => (showDollarAmounts ? value : MASK)

  // The wallet's P/L, as the Wallet tab's rows sum it; no basis reads a dash, never "$0.00".
  const walletPnl = holdings.walletPnl
  const pnlDir = walletPnl ? pnlDirection(walletPnl.pnlUsd, summary) : 0
  const pnlTone = !showDollarAmounts || pnlDir === 0 ? "default" : pnlDir > 0 ? "positive" : "negative"
  const pnlSign = pnlDir > 0 ? "+" : pnlDir < 0 ? "-" : ""
  const pnlPending =
    Boolean(walletId) &&
    (holdings.effectiveBalances === undefined ||
      (holdings.trendsPending && holdings.expectsPnl && holdings.tokens.length + holdings.pools.length > 0))

  // What the wallet's deposits have earned, accruing live as the Earn tab's figure does.
  const lendData = lend.tabData ?? lend.data
  const metrics = buildLendBalanceMetrics(lendData)
  const deposits = openDeposits(lendData.investments)
  const earnedKnown = metrics.interestKnown !== false
  const nothingEarned = metrics.totalSuppliedUsd <= 0 && !(metrics.interestEarnedUsd > 0)
  const earningsPending = Boolean(walletId) && !lend.tabReady

  const onboarding = holdings.onboarding
  const memberSince = typeof onboarding?.sinceMs === "number" ? formatMemberSince(onboarding.sinceMs) : null

  return (
    <section
      className={cn("flex flex-1 flex-col", className)}
      aria-labelledby="portfolio2-overview-title"
      data-testid="portfolio2-overview"
    >
      <h2 id="portfolio2-overview-title" className="sr-only">
        {t("Overview")}
      </h2>
      {/* On a phone the page's own gap already sits over it, under the chart. */}
      <dl className="mb-0 mt-5 space-y-2.5 border-t border-border pt-4 max-lg:mt-0 max-lg:pt-3">
        <OverviewRow
          label={t("Unrealized P/L")}
          pending={pending || pnlPending}
          value={
            walletPnl ? m(bidiFigure(`${pnlSign}${summary(pnlDir === 0 ? 0 : Math.abs(walletPnl.pnlUsd))}`)) : DASH
          }
          tone={walletPnl ? pnlTone : "default"}
        />
        <OverviewRow
          label={t("Position APY")}
          pending={pending}
          value={figures.netApyPct == null ? DASH : formatApy(figures.netApyPct)}
        />
        <OverviewRow
          label={t("Total earnings")}
          pending={pending || earningsPending}
          value={
            nothingEarned ? (
              DASH
            ) : showDollarAmounts ? (
              <LiveAccruingUsd
                baseUsd={earnedKnown ? metrics.interestEarnedUsd : 0}
                ratePerYearUsd={metrics.totalSuppliedUsd * (metrics.netApyPct / 100)}
                // Each deposit's interest is as of its own last accrual: the sum counts from their blended time.
                asOfMs={blendedAsOfMs(
                  deposits.map((inv) => ({ asOfMs: inv.interestAsOfMs, ratePerYearUsd: inv.suppliedUsd * (inv.apyPct / 100) })),
                )}
                monotonic
                fractionDigits={2}
              />
            ) : (
              MASK
            )
          }
        />
        <OverviewRow
          label={t("Health Factor")}
          pending={pending}
          value={formatHealthFactor(figures.lowestHealthFactor)}
        />
        <OverviewRow label={t("Member since")} value={memberSince ?? (guest ? t("None") : DASH)} />
      </dl>
    </section>
  )
}
