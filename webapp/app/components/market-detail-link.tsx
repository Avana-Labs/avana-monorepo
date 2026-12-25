"use client"

import Link, { useLinkStatus } from "next/link"
import type { ComponentProps } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { NAV_FORWARD } from "@/app/components/page-transition"
import { useIntentPrefetch } from "@/app/components/navigation-prefetch"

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

export function MarketDetailLink({ children, className, ...props }: ComponentProps<typeof Link>) {
  const intent = useIntentPrefetch()(typeof props.href === "string" ? props.href : (props.href.pathname ?? "/"))
  return (
    <Link
      transitionTypes={[NAV_FORWARD]}
      {...props}
      prefetch={false}
      onPointerEnter={(e) => (intent.onPointerEnter(), props.onPointerEnter?.(e))}
      onFocus={(e) => (intent.onFocus(), props.onFocus?.(e))}
      onTouchStart={(e) => (intent.onTouchStart(), props.onTouchStart?.(e))}
      className={`relative ${className ?? ""}`}
    >
      {children}
      <OpeningMarket />
    </Link>
  )
}
