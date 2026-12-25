"use client"

import { useLayoutEffect, type ReactNode } from "react"
import Link from "next/link"
import { cn } from "@/lib/utils"
import { primaryCtaClass } from "@/app/components/action-page/action-cta"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { SECTION_TITLE_CLASS } from "@/app/lib/ui/type-scale"
import { TRANSACT_ACCESS_HREF, useTransactAccessCta } from "@/app/lib/transact-access"
import { DeferredRender } from "./deferred-render"

const DETAIL_PAGE_MAX_W = "max-w-[1120px]"

/** Vertical stack of detail page sections with horizontal dividers centered between siblings. */
export const detailSectionStackClass =
  "flex flex-col [&>*:not(:last-child)]:pb-10 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-10"

/**
 * Larger spacing variant for deferred analytics blocks below the fold. The risk disclosures (the closing note) sit
 * close under the FAQ, with a smaller gap on each side of the divider.
 */
export const detailAnalyticsStackClass =
  "flex flex-col [&>*:not(:last-child)]:pb-10 md:[&>*:not(:last-child)]:pb-12 [&>*+*]:border-t [&>*+*]:border-border [&>*+*]:pt-10 md:[&>*+*]:pt-12 [&>*:has(+[role=note])]:!pb-6 [&>[role=note]]:!pt-6"

/** Top divider centered between the about block and analytics sections. */
export const detailAnalyticsSectionClass = "mt-10 border-t border-border pt-10 md:mt-12 md:pt-12"

export function DetailPageWidth({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("mx-auto", DETAIL_PAGE_MAX_W, className)}>{children}</div>
}

/**
 * How far below the viewport the deferred analytics stack mounts. Its sections are lazy chunks that
 * each pop in at full height; mounting about a screen early keeps that growth off screen.
 */
export const DEFERRED_DETAIL_ROOT_MARGIN = "1000px 0px"

/**
 * At the latest this long (ms) after the page has loaded and gone idle, the deferred sections mount even if nobody
 * scrolls near them. Waiting for the viewport alone left a page that is never scrolled far (a full-page screenshot, a
 * reader who stops halfway) with grey skeletons for good (the Risk Module after Collateral bands and
 * the analytics stack at the bottom, at every width).
 */
export const DEFERRED_DETAIL_IDLE_TIMEOUT_MS = 1000

/** Skeleton for the deferred analytics stack, before it mounts and while its lazy module loads. */
export function DeferredDetailPlaceholder({ className = "min-h-[120px]" }: { className?: string }) {
  return (
    <div aria-hidden className={cn("space-y-3 rounded-radius-md p-2", className)}>
      <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
      <div className="h-20 w-full animate-pulse rounded bg-muted/70" />
      <div className="h-20 w-full animate-pulse rounded bg-muted/50" />
    </div>
  )
}

export function DeferredDetailContent({
  children,
  className,
  placeholderClassName = "min-h-[120px]",
}: {
  children: ReactNode
  className?: string
  placeholderClassName?: string
}) {
  return (
    <DeferredRender
      className={className}
      initiallyVisible={process.env.NODE_ENV === "test"}
      rootMargin={DEFERRED_DETAIL_ROOT_MARGIN}
      idleTimeoutMs={DEFERRED_DETAIL_IDLE_TIMEOUT_MS}
      fallback={<DeferredDetailPlaceholder className={placeholderClassName} />}
    >
      {children}
    </DeferredRender>
  )
}

/** How many phone action bars are on screen; the body carries `data-mobile-bar` while any is. */
let shownMobileBars = 0

export function MobileDetailActionBar({ children, className }: { children: ReactNode; className?: string }) {
  const { t } = useTranslation()
  // The compact footer keeps room under its links for this bar (desktop-footer.tsx). It keys on the body's mark, not on
  // the bar being in the document: a hidden page kept mounted keeps its bar, which left an empty band under the footer
  // of a page with no bar. The mark follows the bars of the pages on screen.
  useLayoutEffect(() => {
    shownMobileBars += 1
    document.body.dataset.mobileBar = ""
    return () => {
      shownMobileBars -= 1
      if (shownMobileBars === 0) delete document.body.dataset.mobileBar
    }
  }, [])
  // A guest (or a wallet still onboarding) gets ONE CTA to the dashboard onboarding in place of
  // the product actions, matching the desktop sidebar.
  const accessCta = useTransactAccessCta()
  const accessLabel = accessCta.label
  return (
    <div
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 backdrop-blur supports-[backdrop-filter]:bg-background/80 lg:hidden",
        !accessLabel && className,
      )}
      data-frame="mobile-bar"
    >
      {accessLabel ? (
        <Link
          href={TRANSACT_ACCESS_HREF}
          onClick={accessCta.onClick}
          className={primaryCtaClass({ size: "compact", className: "w-full font-normal" })}
        >
          {t(accessLabel)}
        </Link>
      ) : (
        children
      )}
    </div>
  )
}

const DETAIL_PAGE_NOTICES = {
  borrow:
    "Borrowing against LP tokens involves risk, including liquidation if market conditions move against your position. Avana does not custody your funds, rehypothecate LP positions, or alter how your liquidity operates on underlying AMMs. Loan terms, interest rates, and collateral values are enforced on-chain using transparent oracle systems and automated risk parameters. You remain in full control of your position at all times and can repay or adjust collateral whenever you choose. Only borrow amounts you are comfortable maintaining through market volatility.",
  lend: "Depositing assets involves risk, including smart-contract, oracle, and liquidity risk if market conditions change. Avana does not custody your funds or alter how your deposits operate in the lending market. Deposit rates, utilization, and available liquidity are enforced on-chain using transparent oracle systems and automated risk parameters. You remain in full control of your position at all times and can withdraw available liquidity whenever market conditions allow. Only deposit amounts you are comfortable keeping deployed through changes in utilization and demand.",
  loop: "Looping an LP position involves risk, including liquidation if market conditions move against your leveraged position. Avana does not custody your funds or alter how your liquidity operates on Uniswap. Every loop, deleverage and close runs in one transaction that reverts if any step misses its quote. Leverage limits, interest rates, and collateral values are enforced on-chain using transparent oracle systems and automated risk parameters. You remain in full control of your position at all times and can deleverage or close whenever you choose. Only use leverage you are comfortable maintaining through market volatility.",
} as const

type DetailPageNoticeProduct = keyof typeof DETAIL_PAGE_NOTICES

export function DetailPageNotice({
  className,
  product = "borrow",
}: {
  className?: string
  product?: DetailPageNoticeProduct
}) {
  const { t } = useTranslation()
  return (
    <section role="note" aria-labelledby="risk-disclosures-heading" className={className}>
      {/* D6: the closing section's title on the shared 16px section title, like every other detail section. */}
      <h2 id="risk-disclosures-heading" className={SECTION_TITLE_CLASS}>
        {t("Risk disclosures")}
      </h2>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">{t(DETAIL_PAGE_NOTICES[product])}</p>
    </section>
  )
}
