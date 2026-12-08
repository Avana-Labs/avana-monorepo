"use client"

import Image from "next/image"
import Link from "next/link"
import { TokenIcon } from "@/app/components/token-icon"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { networkModeFor, type NetworkModeId } from "@/app/lib/network-mode/modes"
import type { LendFeaturedGho } from "@/app/lib/lend-system/read-model"
import { SECTION_TITLE_CLASS, STAT_LABEL_CLASS, STAT_VALUE_CLASS, statValueSizeClass } from "@/app/lib/ui/type-scale"
import { cn } from "@/lib/utils"

/**
 * What the card shows on a test chain: a fixed savings rate and size. Nobody borrows GHO there, so its live supply APY
 * reads 0%; the card stays the GHO Savings pitch. Sandbox and the market rows keep their own live numbers.
 */
export const TEST_CHAIN_GHO_SAVINGS = { supplyApyPct: 5.8, suppliedUsd: 20_200_000 } as const

/** The card's numbers: the fixed ones on a test chain, the market's live ones elsewhere. */
export function ghoSavingsShown(gho: LendFeaturedGho, mode: NetworkModeId | null): LendFeaturedGho {
  return mode && networkModeFor(mode).kind === "chain" ? { ...gho, ...TEST_CHAIN_GHO_SAVINGS } : gho
}

/**
 * The Lend page's featured card: GHO savings, with GHO's live supply APY and the GHO supplied, and a Deposit button
 * that opens the GHO supply action. Hidden when GHO is not listed.
 */
export function FeaturedGhoCard({ gho }: { gho: LendFeaturedGho | null }) {
  const { t } = useTranslation()
  const { compact } = useCurrency()
  const mode = useNetworkMode()
  if (!gho) return null
  const shown = ghoSavingsShown(gho, mode)
  const supplied = shown.suppliedUsd
  const apy = Number.isFinite(shown.supplyApyPct) ? `${shown.supplyApyPct.toFixed(2)}%` : "—"

  return (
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
        className="pointer-events-none relative mx-auto -mt-1 mb-3 block h-auto w-full max-w-[380px] lg:hidden"
        data-testid="lend-featured-gho-art-narrow"
      />

      <div className="relative flex items-start justify-between gap-3">
        <TokenIcon symbol="GHO" pixelSize={56} eager />
      </div>

      <div className="relative mt-4 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <h2 className={SECTION_TITLE_CLASS}>
            {t("GHO Savings")}
          </h2>
          <p className="mt-1 max-w-[560px] text-[14px] leading-relaxed text-muted-foreground">
            {t("Earn yield on GHO, paid by LP borrowers.")}
          </p>
          <dl className="mt-4 flex gap-8">
            <div>
              <dt className={STAT_LABEL_CLASS}>{t("APY")}</dt>
              <dd className={cn("mt-1 text-foreground", STAT_VALUE_CLASS, statValueSizeClass(""))}>{apy}</dd>
            </div>
            <div>
              <dt className={STAT_LABEL_CLASS}>{t("Deposited")}</dt>
              <dd className={cn("mt-1 text-foreground", STAT_VALUE_CLASS, statValueSizeClass(""))}>
                {Number.isFinite(supplied) ? compact(supplied) : "—"}
              </dd>
            </div>
          </dl>
        </div>
        {/* The primary CTA in GHO green (the art's darker green, so the white text keeps its contrast) in both themes. */}
        <Link
          href={actionPagePath("lend", "deposit", { market: gho.marketId })}
          className="inline-flex h-11 shrink-0 items-center justify-center rounded-full bg-[#1E8F37] px-6 text-[15px] font-medium text-white transition-colors hover:bg-[#1A7D30]"
        >
          {t("Deposit")}
        </Link>
      </div>
    </section>
  )
}
