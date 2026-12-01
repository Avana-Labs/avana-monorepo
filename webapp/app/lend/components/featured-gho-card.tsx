"use client"

import Link from "next/link"
import { TokenIcon } from "@/app/components/token-icon"
import { HowItWorks } from "@/app/components/how-it-works"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { LendFeaturedGho } from "@/app/lib/lend-system/read-model"

/**
 * The Lend page's featured card: GHO savings, with GHO's live supply APY and the GHO supplied, and a Deposit button
 * that opens the GHO supply action. Hidden when GHO is not listed.
 */
export function FeaturedGhoCard({ gho }: { gho: LendFeaturedGho | null }) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  if (!gho) return null
  const supplied = gho.suppliedUsd
  const apy = Number.isFinite(gho.supplyApyPct) ? `${gho.supplyApyPct.toFixed(2)}%` : "—"

  return (
    <section
      aria-label={t("GHO Savings")}
      className="relative overflow-hidden rounded-radius-xl border border-border/70 bg-card p-5 md:p-6"
      data-testid="lend-featured-gho"
    >
      {/* Decoration on the right side, in the brand colour. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-2/3 md:w-1/2">
        <div className="absolute inset-0 bg-gradient-to-l from-brand/15 via-brand/5 to-transparent" />
        <div className="absolute -right-10 -top-16 size-56 rounded-full bg-brand/20 blur-3xl" />
        <div className="absolute -bottom-20 right-24 size-48 rounded-full bg-brand/10 blur-3xl" />
      </div>

      <div className="relative flex items-start justify-between gap-3">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted">
          <TokenIcon symbol="GHO" size="md" eager />
        </span>
        <HowItWorks topic="lend" className="hidden md:inline-flex" />
      </div>

      <div className="relative mt-4 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <h2 className="text-[22px] font-normal tracking-[-0.01em] text-foreground md:text-[24px]">
            {t("GHO Savings")}
          </h2>
          <p className="mt-1 max-w-[560px] text-[14px] leading-relaxed text-muted-foreground">
            {t("Earn interest from LP-backed GHO borrowing on Aave V4, aligned with Aave.")}
          </p>
          <dl className="mt-4 flex gap-8">
            <div>
              <dt className="text-[13px] text-muted-foreground">{t("APY")}</dt>
              <dd className="text-[18px] tabular-nums text-foreground">{apy}</dd>
            </div>
            <div>
              <dt className="text-[13px] text-muted-foreground">{t("Deposited")}</dt>
              <dd className="text-[18px] tabular-nums text-foreground">
                {Number.isFinite(supplied) ? compact(supplied) : "—"}
              </dd>
            </div>
          </dl>
        </div>
        <Link
          href={actionPagePath("lend", "deposit", { market: gho.marketId })}
          className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-foreground px-6 text-[15px] font-medium text-background transition-opacity hover:opacity-90"
        >
          {t("Deposit")}
        </Link>
      </div>
    </section>
  )
}
