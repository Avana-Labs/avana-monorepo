"use client"

import { useEffect, useState } from "react"
import { ActionIcon } from "@/app/components/action-icon"
import { primaryCtaClass, secondaryCtaClass } from "@/app/components/action-page/action-cta"
import {
  DeferredDetailContent,
  detailSectionStackClass,
  MobileDetailActionBar,
} from "@/app/components/detail-page-primitives"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useUmbrella, type UmbrellaActionKind } from "@/app/lib/umbrella/session"
import { cn } from "@/lib/utils"
import { UmbrellaHero } from "./_detail/UmbrellaHero"
import { UmbrellaPositions } from "./_detail/UmbrellaPositions"
import { UmbrellaCooldown } from "./_detail/UmbrellaCooldown"
import { UmbrellaOverview, UmbrellaSurfaceDetails } from "./_detail/UmbrellaCoverage"
import { UmbrellaLearn } from "./_detail/UmbrellaLearn"
import { UmbrellaSidebar } from "./_detail/UmbrellaSidebar"
import { UmbrellaSuppliedShares } from "./_detail/SuppliedShares"
import { UmbrellaMobileSidebarSheet } from "./_detail/UmbrellaMobileSidebarSheet"

/**
 * The sandbox Umbrella page layout, with live coverage and per-wallet positions. `initialAction` (the page's
 * `?tab=` link) picks the action sidebar's first tab; without it the sidebar opens on Stake.
 */
export function UmbrellaWorkspace({ initialAction }: { initialAction?: UmbrellaActionKind } = {}) {
  const { t } = useTranslation()
  const { entries, loaded, busy, clearTransaction } = useUmbrella()
  const [selected, setSelected] = useState("")
  const [surface, setSurface] = useState("")
  const [sheet, setSheet] = useState(false)
  const [action, setAction] = useState<UmbrellaActionKind>(initialAction ?? "stake")
  const [actionKey, setActionKey] = useState(0)

  // On a phone the sidebar lives in a sheet: a link to a tab opens it there, as the page's own buttons do.
  useEffect(() => {
    if (initialAction && window.innerWidth < 1024) setSheet(true)
  }, [initialAction])
  const selectedId = entries.some((entry) => entry.id === selected) ? selected : (entries[0]?.id ?? "")

  function openAction(id: string, next: UmbrellaActionKind) {
    if (busy) {
      if (window.innerWidth < 1024) setSheet(true)
      return
    }
    clearTransaction()
    setSelected(id)
    setAction(next)
    setActionKey((key) => key + 1)
    if (window.innerWidth < 1024) setSheet(true)
  }

  return (
    <div className="bg-background">
      <main className="container mx-auto px-3 py-6 pb-28 sm:px-4 md:py-10 lg:pb-10">
        <h1 className="sr-only">Umbrella</h1>
        <div className="mx-auto max-w-[1120px]">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-x-20">
            <div className={cn(detailSectionStackClass, "min-w-0")}>
              <div className="space-y-10">
                <UmbrellaHero />
                <UmbrellaSuppliedShares entries={entries} />
                <UmbrellaPositions
                  onSelectMarket={(id) => {
                    if (!busy && id !== selectedId) {
                      setSelected(id)
                      setActionKey((key) => key + 1)
                    }
                  }}
                  onAction={openAction}
                />
              </div>
              <UmbrellaCooldown onAction={openAction} />
              {loaded && !entries.some((entry) => entry.market) ? (
                <p role="status" className="text-[13px] text-muted-foreground">
                  {t("Market data is unavailable. Retrying automatically.")}
                </p>
              ) : null}
              {entries.some((entry) => entry.market) ? (
                <DeferredDetailContent>
                  <div className={detailSectionStackClass}>
                    <UmbrellaOverview />
                    <UmbrellaSurfaceDetails selectedId={surface || selectedId} onSelect={setSurface} />
                    <UmbrellaLearn />
                  </div>
                </DeferredDetailContent>
              ) : null}
            </div>
            <aside className="hidden lg:block lg:self-start" aria-label={t("Umbrella actions")}>
              <div className="sticky top-20 space-y-8">
                <UmbrellaSidebar
                  key={actionKey}
                  marketId={selectedId}
                  onMarketChange={setSelected}
                  initialTab={action}
                />
              </div>
            </aside>
          </div>
          <MobileDetailActionBar className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => openAction(selectedId, "unstake")}
              aria-label={t("Unstake from umbrella")}
              className={secondaryCtaClass({ size: "compact", className: "gap-2.5 font-bold [&_svg]:size-5" })}
            >
              <ActionIcon label={t("Unstake")} />
              {t("Unstake")}
            </button>
            <button
              type="button"
              onClick={() => openAction(selectedId, "stake")}
              aria-label={t("Stake in umbrella")}
              className={primaryCtaClass({ size: "compact", className: "gap-2.5 font-bold [&_svg]:size-5" })}
            >
              <ActionIcon label={t("Stake")} />
              {t("Stake")}
            </button>
          </MobileDetailActionBar>
          <UmbrellaMobileSidebarSheet
            open={sheet}
            onOpenChange={setSheet}
            marketId={selectedId}
            onMarketChange={setSelected}
            initialTab={action}
            sessionKey={actionKey}
          />
        </div>
      </main>
    </div>
  )
}
