"use client"

import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { QuoteDeviation } from "@/app/lib/swap-system/quote-deviation"
import { impactPctLabel } from "@/app/lib/swap-system/swap-labels"

/** One quiet line when a quote is far from the market price (`quoteDeviation`); nothing otherwise. */
export function SwapPriceNotice({ deviation }: { deviation: QuoteDeviation | null }) {
  const { t } = useTranslation()
  if (!deviation) return null
  const text = t(deviation.direction === "above" ? "Quote is {pct}% above the market price" : "Quote is {pct}% below the market price")
  return (
    <div data-testid="swap-price-notice">
      <ActionStatusLine>{text.replace("{pct}", impactPctLabel(deviation.pct))}</ActionStatusLine>
    </div>
  )
}
