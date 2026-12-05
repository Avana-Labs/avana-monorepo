"use client"

import Link, { useLinkStatus } from "next/link"
import type { ComponentProps } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { NAV_FORWARD } from "@/app/components/page-transition"

/** Read out while the market opens; nothing is drawn (UX17: the top bar is the app's one loading line). */
function OpeningMarket() {
  const { pending } = useLinkStatus()
  const { t } = useTranslation()
  if (!pending) return null
  return (
    <span role="status" data-testid="market-detail-opening" className="sr-only">
      {t("Loading…")}
    </span>
  )
}

/** A market link that announces loading to screen readers while its page opens. */
export function MarketDetailLink({ children, className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link transitionTypes={[NAV_FORWARD]} {...props} prefetch={false} className={`relative ${className ?? ""}`}>
      {children}
      <OpeningMarket />
    </Link>
  )
}
