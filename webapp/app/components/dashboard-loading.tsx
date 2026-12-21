"use client"

import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * A Portfolio section's loading state (its tabs, tabs/tab-loading.tsx, and the account sections Rewards shares).
 * Surfaces a retry notice after ~12s so a stuck snapshot does not spin silently forever. Rendered bare (no `Page`
 * wrapper): the route already supplies `main.container > div`. Apart from loading-states.tsx, which brings every detail
 * page's frame along.
 */
export function DashboardLoading({ onRetry, children }: { onRetry?: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12_000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <div role="status" aria-busy="true" aria-live="polite" aria-label={t("Loading")}>
      <span className="sr-only">{t("Loading dashboard…")}</span>
      {slow ? (
        <div className="mb-6 flex flex-col items-center gap-2 rounded-radius-md border border-border/60 bg-card px-4 py-5 text-center">
          <p className="text-[13px] text-muted-foreground">{t("This is taking longer than usual.")}</p>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="text-[13px] font-normal text-foreground underline underline-offset-4 hover:no-underline"
            >
              {t("Try again")}
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  )
}
