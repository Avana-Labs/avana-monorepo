"use client"

import { X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { UmbrellaSidebar } from "./UmbrellaSidebar"

/**
 * Umbrella's actions below lg, in the app's own bottom sheet (S7-117): never over 60% of a phone, it scrolls inside. It
 * shares the desktop sidebar and live transaction state.
 */
export function UmbrellaMobileSidebarSheet({
  open,
  onOpenChange,
  marketId,
  onMarketChange,
  initialTab,
  initialAmount,
  sessionKey,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  marketId: string
  onMarketChange: (id: string) => void
  initialTab: UmbrellaActionKind
  initialAmount?: string
  sessionKey: number
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-label={t("Umbrella actions")}
        className="block max-md:px-3 max-md:pb-3 max-md:pt-6 md:max-w-[392px] md:rounded-radius-lg md:p-4"
      >
        <DialogTitle className="sr-only">{t("Umbrella actions")}</DialogTitle>
        <DialogDescription className="sr-only">
          {t("Stake, claim rewards, start cooldown, or unstake from the umbrella safety module.")}
        </DialogDescription>
        {/* Like every action page: the name and a plain close icon, no subtitle, no bordered Close button, no rule. */}
        <div className="flex items-center justify-between px-1 pb-2 md:px-0">
          <div className="text-[18px] font-medium">Umbrella</div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label={t("Close umbrella actions")}
            className="-mr-1 inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <UmbrellaSidebar
          key={sessionKey}
          marketId={marketId}
          onMarketChange={onMarketChange}
          initialTab={initialTab}
          initialAmount={initialAmount}
        />
      </DialogContent>
    </Dialog>
  )
}
