"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  DeferredDetailContent,
  detailSectionStackClass,
  MobileDetailActionBar,
} from "@/app/components/detail-page-primitives"
import { PhoneActionPair } from "@/app/components/phone-action-pair"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useTransactAccess } from "@/app/lib/transact-access"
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

/** The phone bar's Manage sheet on Umbrella (C23): every action but Stake, in the sidebar's order. */
const UMBRELLA_MORE_ACTIONS: readonly { kind: UmbrellaActionKind; label: string }[] = [
  { kind: "claim", label: "Claim" },
  { kind: "cooldown", label: "Cooldown" },
  { kind: "unstake", label: "Unstake" },
]

type UmbrellaWorkspaceProps = { initialAction?: UmbrellaActionKind; initialAsset?: string; initialAmount?: string }

/**
 * The sandbox Umbrella page layout, with live coverage and per-wallet positions. `initialAction` (the page's
 * `?tab=` link) picks the action sidebar's first tab; without it the sidebar opens on Stake.
 */
export function UmbrellaWorkspace(props: UmbrellaWorkspaceProps = {}) {
  const { bfcacheId } = useRouter()
  const { busy, clearTransaction } = useUmbrella()
  // A visited page stays mounted while hidden, so a later link (Portfolio's "Unstake", an Ask AI proposal, Quick
  // action "Stake") found the last tab, reserve and amount, and the last receipt. Each new visit, or a link to another
  // tab, reserve or amount, starts the layout afresh; back and forward keep it as it was.
  const visit = [bfcacheId, props.initialAction, props.initialAsset, props.initialAmount].join("|")
  const shownVisit = useRef(visit)
  useLayoutEffect(() => {
    if (shownVisit.current === visit) return
    shownVisit.current = visit
    // A finished stake's receipt belongs to the last visit; one still in the wallet stays on screen.
    if (!busy) clearTransaction()
  }, [busy, clearTransaction, visit])
  return <UmbrellaWorkspaceLayout key={visit} {...props} />
}

function UmbrellaWorkspaceLayout({ initialAction, initialAsset, initialAmount }: UmbrellaWorkspaceProps) {
  const { t } = useTranslation()
  const { entries, loaded, busy, clearTransaction } = useUmbrella()
  const [selected, setSelected] = useState("")
  const [surface, setSurface] = useState("")
  const [sheet, setSheet] = useState(false)
  const [action, setAction] = useState<UmbrellaActionKind>(initialAction ?? "stake")
  const [actionKey, setActionKey] = useState(0)
  // The wallet's positions are still being read (the same test as the hero's grey bars). They arrive above the
  // overview, so it waits for them rather than being pushed down the page (a phone's layout shift of 0.29).
  const guest = useTransactAccess() === "guest"
  const reading = !guest && (!loaded || entries.some((entry) => entry.market && !entry.position && !entry.walletError))

  // The phone's Stake sheet closes when the page is hidden, so it is not still open over the page on the way back.
  useLayoutEffect(() => () => setSheet(false), [])
  // On a phone the sidebar lives in a sheet: a link to a tab opens it there, as the page's own buttons do.
  useEffect(() => {
    if (initialAction && window.innerWidth < 1024) setSheet(true)
  }, [initialAction])
  // Until the visitor picks a reserve, a linked asset's reserve is selected, else the first.
  const linkedId = initialAsset
    ? entries.find((entry) => entry.market?.symbol.toUpperCase() === initialAsset)?.id
    : undefined
  const picked = entries.some((entry) => entry.id === selected) ? selected : linkedId
  const selectedId = picked ?? entries[0]?.id ?? ""

  /** Manage's action opens on the reserve picked, else the first one it can act on (Claim where there are rewards). */
  function reserveFor(kind: UmbrellaActionKind) {
    if (picked) return picked
    const usable = entries.find(({ position }) =>
      kind === "claim" ? position?.rewards.some((reward) => reward.amount > 0n) : position && position.staked > 0n,
    )
    return usable?.id ?? selectedId
  }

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
        <div className="mx-auto max-w-[1120px]">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-x-20">
            <div className={cn(detailSectionStackClass, "min-w-0")}>
              <div className={cn("space-y-10", reading && "min-h-screen")}>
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
              {!reading && entries.some((entry) => entry.market) ? (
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
                  initialAmount={actionKey === 0 ? initialAmount : undefined}
                />
              </div>
            </aside>
          </div>
          {/* C23: Stake on the left in brand, then Manage with Claim, Cooldown and Unstake, as on the detail pages. */}
          <MobileDetailActionBar className="grid grid-cols-2 gap-3">
            <PhoneActionPair
              main={{
                key: "stake",
                label: "Stake",
                ariaLabel: "Stake in umbrella",
                onSelect: () => openAction(selectedId, "stake"),
              }}
              more={UMBRELLA_MORE_ACTIONS.map(({ kind, label }) => ({
                key: kind,
                label,
                onSelect: () => openAction(reserveFor(kind), kind),
              }))}
            />
          </MobileDetailActionBar>
          <UmbrellaMobileSidebarSheet
            open={sheet}
            onOpenChange={setSheet}
            marketId={selectedId}
            onMarketChange={setSelected}
            initialTab={action}
            initialAmount={actionKey === 0 ? initialAmount : undefined}
            sessionKey={actionKey}
          />
        </div>
      </main>
    </div>
  )
}
