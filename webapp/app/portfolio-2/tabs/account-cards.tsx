"use client"

import type { ReactNode } from "react"
import { ActionMetricHelp } from "@/app/components/action-page/action-metric-help"
import { BorrowingPowerMeter, borrowingPowerFigures } from "@/app/dashboard/borrow-tab/debts-table"
import { HealthFactorZonesMeter } from "@/app/dashboard/borrow-tab/supplies-table"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { formatHealthFactor } from "@/app/lib/data/borrow-domain"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"
import { HealthChip, StatusPill } from "./group-primitives"

const MASK = "••"

/** The Borrowing Power card's status pill, in the tones of the groups' health pills. */
const BORROWING_POWER_STATUS = {
  good: { label: "GOOD", className: "bg-emerald-500/10 text-success", dotClassName: "bg-emerald-500" },
  risk: { label: "RISK", className: "bg-rose-500/10 text-rose-600 dark:text-rose-400", dotClassName: "bg-rose-500" },
  none: { label: "NONE", className: "bg-muted text-muted-foreground", dotClassName: "bg-muted-foreground" },
} as const

/**
 * An account's card in the page's own style (P22): the For you cards' frame and padding, a 15px title with its help,
 * the figure in the page's data type, a status pill like the groups' health pills, then the account's meter, the one
 * the current Portfolio draws.
 */
function AccountCard({
  title,
  help,
  figure,
  status,
  children,
}: {
  title: string
  help: string
  figure: ReactNode
  status: ReactNode
  children: ReactNode
}) {
  return (
    <section className="rounded-radius-card border border-border bg-background p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <h4 className="truncate text-[15px] font-medium text-foreground">{title}</h4>
          <ActionMetricHelp topic={title} text={help} />
        </div>
        {status}
      </div>
      {/* DS1: a stat figure (20px); the page's balance is its one hero figure. */}
      <div className={cn("mt-3 text-foreground", STAT_VALUE_CLASS, statValueSizeClass(""))}>{figure}</div>
      {/* Room above the meter for the Borrowing Power card's percentage marker. */}
      <div className="mt-9">{children}</div>
    </section>
  )
}

/** One account's health factor, its band and its place on the band scale. */
export function CreditHealthCard({ healthFactor, help }: { healthFactor: number | null; help: string }) {
  const { t } = useTranslation()
  return (
    <AccountCard
      title={t("Credit Health")}
      help={help}
      figure={formatHealthFactor(healthFactor)}
      status={<HealthChip value={healthFactor} bandOnly />}
    >
      <HealthFactorZonesMeter value={healthFactor} />
    </AccountCard>
  )
}

/** What one account may still borrow before its liquidation value, and how much of that its debt uses. */
export function BorrowingPowerCard({
  borrowedUsd,
  collateralUsd,
  liquidationThresholdPct,
  dailyInterestUsd,
  accruedInterestUsd,
  masked,
}: {
  borrowedUsd: number
  collateralUsd: number
  liquidationThresholdPct?: number
  dailyInterestUsd?: number
  accruedInterestUsd?: number
  masked: boolean
}) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const { remainingBorrowingPowerUsd, status } = borrowingPowerFigures(
    borrowedUsd,
    collateralUsd,
    liquidationThresholdPct,
  )
  const pill = BORROWING_POWER_STATUS[status]
  return (
    <AccountCard
      title={t("Borrowing Power")}
      help={t(
        "Remaining room to borrow before your position approaches liquidation, based on current collateral and outstanding debt.",
      )}
      figure={masked ? MASK : compact(remainingBorrowingPowerUsd)}
      status={
        <StatusPill className={pill.className} dotClassName={pill.dotClassName}>
          {t(pill.label)}
        </StatusPill>
      }
    >
      <BorrowingPowerMeter
        borrowedUsd={borrowedUsd}
        collateralUsd={collateralUsd}
        showBalance={!masked}
        liquidationThresholdPct={liquidationThresholdPct}
        dailyInterestUsd={dailyInterestUsd}
        accruedInterestUsd={accruedInterestUsd}
        tickRingOffsetClassName="ring-offset-background"
      />
    </AccountCard>
  )
}
