"use client"

import { lazy, Suspense, useLayoutEffect, useState, type ComponentProps } from "react"
import { HomeSwapAction } from "./home/home-swap-action"
import { HomeWorkspaceCard } from "./home/home-workspace-card"
import { ActionSessionLoading } from "./action-page/action-session-loading"
import { useTranslation } from "@/app/lib/i18n/use-translation"

type HomeMode = ComponentProps<typeof HomeWorkspaceCard>["mode"]

const HomePageGuestRuntime = lazy(async () => ({
  default: (await import("./home-page-guest-runtime")).HomePageGuestRuntime,
}))

/** The workspace card while its runtime downloads: the card, its tabs and the form's loading state. */
export function HomeWorkspaceLoading({ mode, onModeChange }: { mode: HomeMode; onModeChange?: (mode: HomeMode) => void }) {
  return (
    <main className="bg-background">
      {/* No h1 here: the server's HTML holds this loading state beside the page that replaces it, and a page has one. */}
      <HomeWorkspaceCard mode={mode} onModeChange={onModeChange ?? (() => {})}>
        {/* Swap waits as the Swap form itself (it needs no wallet session), not a generic "Amount · Continue" card
            that turned into Sell and Buy a moment later (B1c / B1z5). */}
        {mode === "swap" ? <HomeSwapAction /> : <ActionSessionLoading />}
      </HomeWorkspaceCard>
    </main>
  )
}

/** The guest swap preview uses oracle prices without starting a wallet session. */
export function HomePageGuestWorkspace() {
  const [mode, setMode] = useState<HomeMode>("swap")
  const { t } = useTranslation()
  // The page stays mounted while hidden: a guest who picked Borrow, left Home and came back found Borrow. Home opens
  // on Swap again, as it does for a signed-in wallet (home-page-workspace-runtime.tsx).
  useLayoutEffect(() => () => setMode("swap"), [])

  // Once a product tab is requested, keep the normal workspace mounted so its
  // sessions and tab switching have exactly the same lifetime as before.
  if (mode !== "swap") {
    return (
      <Suspense fallback={<HomeWorkspaceLoading mode={mode} onModeChange={setMode} />}>
        <HomePageGuestRuntime initialMode={mode} />
      </Suspense>
    )
  }

  return (
    <main className="bg-background">
      {/* The page's one title, in the reader's language: the nav's own name for this page. */}
      <h1 className="sr-only">{t("Trade")}</h1>
      <HomeWorkspaceCard mode={mode} onModeChange={setMode}>
        <HomeSwapAction />
      </HomeWorkspaceCard>
    </main>
  )
}
