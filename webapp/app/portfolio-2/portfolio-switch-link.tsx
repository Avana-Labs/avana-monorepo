"use client"

import Link from "next/link"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/**
 * The link between the two Portfolio pages while both are up for review: "Try the new Portfolio" on /dashboard,
 * "Back to the current Portfolio" on /portfolio-2. Removed with whichever page is dropped.
 */
export function PortfolioSwitchLink({ to }: { to: "new" | "current" }) {
  const { t } = useTranslation()
  return (
    <Link
      href={to === "new" ? "/portfolio-2" : "/dashboard"}
      className="text-[13px] text-brand hover:underline"
      data-testid="portfolio-switch-link"
    >
      {to === "new" ? t("Try the new Portfolio") : t("Back to the current Portfolio")}
    </Link>
  )
}
