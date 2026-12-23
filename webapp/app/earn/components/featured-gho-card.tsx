"use client"

import { formatPercent } from "@/app/lib/format"
import { riskPremiumLabel } from "@/app/lib/borrow-market-rows"
import Image from "next/image"
import Link from "next/link"
import { TokenIcon } from "@/app/components/token-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { PhoneActionPair } from "@/app/components/phone-action-pair"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { NetworkModeId } from "@/app/lib/network-mode/modes"
import { shownSuppliedUsd, type LendFeaturedGho } from "@/app/lib/lend-system/read-model"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { FitFigure } from "@/app/lib/ui/fit-figure"
import { STAT_LABEL_CLASS, STAT_VALUE_CLASS } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * The card's numbers: the GHO market's own live ones on every network, so its APY is the one the Earn table and the
 * Deposit page show (B3, 8 Dec 2026: the card read a fixed 5.80% on Sepolia while the deposit read 0.00%).
 */
export function ghoSavingsShown(gho: LendFeaturedGho, _mode?: NetworkModeId | null): LendFeaturedGho {
  return gho
}

/**
 * The Lend page's featured card: GHO savings, with GHO's live supply APY and the GHO supplied, and a Deposit button
 * that opens the GHO supply action. Hidden when GHO is not listed.
 */
export function FeaturedGhoCard({ gho }: { gho: LendFeaturedGho | null }) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const priceFor = useCanonicalPriceFor()
  if (!gho) return null
  const shown = ghoSavingsShown(gho)
  // Valued as the Earn table's GHO row is, so the card and the row show one figure (items 23 and 25, 23 Dec).
  const supplied =
    shown.suppliedTokens !== undefined && shown.unitPriceUsd !== undefined
      ? shownSuppliedUsd(
          { totalSupplied: shown.suppliedTokens, totalSuppliedUsd: shown.suppliedUsd, assetPriceUsd: shown.unitPriceUsd },
          priceFor("GHO") ?? shown.unitPriceUsd,
        )
      : shown.suppliedUsd
  const apy = Number.isFinite(shown.supplyApyPct) ? formatPercent(shown.supplyApyPct) : "—"
  const premium = riskPremiumLabel(shown.riskPremiumApyPct)
  const depositHref = actionPagePath("lend", "deposit", { market: gho.marketId })

  return (
    <>
    <section
      aria-label={t("GHO Savings")}
      className="relative overflow-hidden rounded-radius-xl border border-border/70 bg-card p-5 md:p-6"
      data-testid="lend-featured-gho"
    >
      {/* The card's art: someone saving GHO in a piggy bank. The whole scene beside the text on wide screens, a
          cropped banner above it on narrow ones. */}
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-2/3 md:w-1/2">
        <div className="absolute inset-0 bg-gradient-to-l from-[#2EBA4A]/15 via-[#2EBA4A]/5 to-transparent" />
      </div>
      <Image
        src="/illustrations/gho-savings.svg"
        alt=""
        aria-hidden
        width={800}
        height={232}
        unoptimized
        loading="eager"
        className="pointer-events-none absolute inset-y-0 right-0 hidden h-full w-auto lg:block"
        data-testid="lend-featured-gho-art"
      />
      <Image
        src="/illustrations/gho-savings-phone.svg"
        alt=""
        aria-hidden
        width={490}
        height={232}
        unoptimized
        // The phone's largest paint on Earn: fetched at once, not lazily after hydration (Lighthouse 14 Dec: 0.9s late).
        loading="eager"
        fetchPriority="high"
        className="pointer-events-none relative mx-auto -mt-1 mb-3 block h-auto w-full max-w-[380px] lg:hidden"
        data-testid="lend-featured-gho-art-narrow"
      />

      <div className="relative flex items-start justify-between gap-3">
        <TokenIcon symbol="GHO" pixelSize={56} eager />
      </div>

      <div className="relative mt-4 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <dl className="flex gap-8">
            <div>
              <dt className={STAT_LABEL_CLASS}>{t("APY")}</dt>
              <dd className={cn("mt-1 text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
                {apy}
                {/* The Earn row's green "+X%": what borrowers' risk premiums add on top of the APY. */}
                {premium ? (
                  <span className="ms-1.5 text-[13px] tabular-nums text-success" data-testid="risk-premium-label">
                    {premium}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className={STAT_LABEL_CLASS}>{t("Deposited")}</dt>
              <dd className={cn("mt-1 text-foreground", STAT_VALUE_CLASS, "text-[20px]")}>
                <FitFigure value={Number.isFinite(supplied) ? compact(supplied) : "—"} />
              </dd>
            </div>
          </dl>
        </div>
        {/* The primary CTA in brand cyan with white text, as every other primary button (22 Dec QA: it was GHO green).
            Below lg it is the pinned bottom bar's (the phone rule: no buttons in cards). */}
        <Link
          href={depositHref}
          className="inline-flex h-11 shrink-0 max-lg:hidden items-center justify-center rounded-full bg-[#2EBA4A] px-6 text-[15px] font-medium text-white transition-colors hover:bg-[#2EBA4A]/90 active:bg-[#2EBA4A]/80"
        >
          {t("Deposit")}
        </Link>
      </div>
    </section>
    {/* Phones and tablets: the page's main action, GHO's deposit, in the one pinned bottom bar. */}
    <MobileDetailActionBar>
      <PhoneActionPair main={{ key: "deposit", label: "Deposit", href: depositHref }} more={[]} />
    </MobileDetailActionBar>
    </>
  )
}
