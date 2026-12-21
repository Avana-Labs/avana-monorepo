"use client"

import { X } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import type { UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { UmbrellaSidebar } from "./UmbrellaSidebar"

/** The sandbox mobile action sheet shares the desktop sidebar and live transaction state. */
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
        fullScreenOnMobile
        aria-label={t("Umbrella actions")}
        className="max-md:flex max-md:flex-col max-md:overflow-hidden md:max-w-[420px] md:rounded-radius-lg md:p-4"
      >
        <DialogTitle className="sr-only">{t("Umbrella actions")}</DialogTitle>
        <DialogDescription className="sr-only">
          {t("Stake, claim rewards, start cooldown, or unstake from the umbrella safety module.")}
        </DialogDescription>
        {/* Like every action page: the name and a plain close icon, no subtitle, no bordered Close button, no rule. */}
        <div className="flex items-center justify-between px-4 pb-1 pt-3 max-md:pt-6 md:px-0 md:pt-0">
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
        <div className="flex-1 overflow-y-auto px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 md:px-0 md:pt-0">
          <UmbrellaSidebar
            key={sessionKey}
            marketId={marketId}
            onMarketChange={onMarketChange}
            initialTab={initialTab}
            initialAmount={initialAmount}
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
