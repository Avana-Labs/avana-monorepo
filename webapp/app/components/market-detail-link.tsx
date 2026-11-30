"use client"

import Link, { useLinkStatus } from "next/link"
import type { ComponentProps } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

function OpeningMarket() {
  const { pending } = useLinkStatus()
  const { t } = useTranslation()
  if (!pending) return null
  return (
    <span role="status" data-testid="market-detail-opening" className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-brand">
      <span className="sr-only">{t("Loading…")}</span>
    </span>
  )
}

/** Keeps market links native and shows which one is loading. */
export function MarketDetailLink({ children, className, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props} prefetch={false} className={`relative ${className ?? ""}`}>
      {children}
      <OpeningMarket />
    </Link>
  )
}
