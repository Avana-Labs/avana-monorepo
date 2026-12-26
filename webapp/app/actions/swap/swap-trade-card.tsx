"use client"

import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { HomeSwapAction } from "@/app/components/home/home-swap-action"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The Swap page: the Trade card's own Swap form, so a swap opened from a row looks the same as on Trade. */
export function SwapTradeCard({
  initialFrom,
  initialTo,
  returnHref,
}: {
  initialFrom?: string
  initialTo?: string
  returnHref: string
}) {
  const { t } = useTranslation()
  return (
    <ActionPageShell title="Swap" hideTitle closeHref={returnHref}>
      <h1 className="sr-only">{t("Swap")}</h1>
      <HomeSwapAction initialFrom={initialFrom} initialTo={initialTo} returnHref={returnHref} />
    </ActionPageShell>
  )
}
