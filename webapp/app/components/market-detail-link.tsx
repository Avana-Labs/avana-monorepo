"use client"

import Link, { useLinkStatus } from "next/link"
import type { ComponentProps } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

function OpeningMarket({ showUnderline }: { showUnderline: boolean }) {
  const { pending } = useLinkStatus()
  const { t } = useTranslation()
  if (!pending) return null
  return (
    <span
      role="status"
      data-testid="market-detail-opening"
      className={showUnderline ? "absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand" : "sr-only"}
    >
      <span className={showUnderline ? "sr-only" : undefined}>{t("Loading…")}</span>
    </span>
  )
}

/** Announces loading for market links. Featured cards can display a loading underline. */
export function MarketDetailLink({
  children,
  className,
  showPendingUnderline = false,
  ...props
}: ComponentProps<typeof Link> & { showPendingUnderline?: boolean }) {
  return (
    <Link {...props} prefetch={false} className={`relative ${className ?? ""}`}>
      {children}
      <OpeningMarket showUnderline={showPendingUnderline} />
    </Link>
  )
}
