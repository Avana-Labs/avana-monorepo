"use client"

import { useEffect, useState } from "react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import type { HomeMode } from "@/app/lib/home-view-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HomeWorkspaceCard } from "@/app/components/home/home-workspace-card"
import { HomeSwapAction } from "@/app/components/home/home-swap-action"
import {
  ActionLoadingCollateralContext,
  ActionLoadingLabelContext,
  ActionSessionLoading,
  ActionSessionUnavailable,
} from "@/app/components/action-page/action-session-loading"
import { getActionDescriptor } from "@/app/lib/action-system/contracts"
import { useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { AvanaSessionsProvider } from "@/app/lib/avana-session/chain-sessions-provider"
import { useMarketsLoadState } from "@/app/lib/avana-session/use-markets-load-state"

// Swap is the initial mode. The other action forms stay off the initial workspace load and download once the page is
// idle, so selecting a tab opens on its form at once (preloaded-component.tsx).
const BorrowActionPageClient = preloadedComponent(
  () => import("@/app/components/action-page/borrow-action-page-client").then((mod) => mod.BorrowActionPageClient),
  () => <ActionSessionLoading />,
)

export function HomePageWorkspaceRuntime({
  walletId,
  initialMode = "swap",
}: {
  walletId?: string
  initialMode?: HomeMode
}) {
  if (walletId) {
    return (
      <AvanaSessionsProvider walletId={walletId}>
        <HomePageWorkspace initialMode={initialMode} />
      </AvanaSessionsProvider>
    )
  }

  return <HomePageWorkspace initialMode={initialMode} />
}

function HomePageWorkspace({ initialMode }: { initialMode: HomeMode }) {
  const [mode, setMode] = useState<HomeMode>(initialMode)
  const { t } = useTranslation()
  // `cacheComponents` keeps a visited page alive (hidden) in React Activity, so Home came back on the last tab with
  // its receipt ("Remove successful" after Earn → Trade). Effects clean up when the page is hidden: reset there, and a
  // new visit key gives every form a fresh start.
  const [visit, setVisit] = useState(0)
  useEffect(
    () => () => {
      setMode(initialMode)
      setVisit((n) => n + 1)
    },
    [initialMode],
  )

  return (
    <main className="bg-background">
      <h1 className="sr-only">{t("Trade")}</h1>
      <HomeWorkspaceCard key={visit} mode={mode} onModeChange={setMode}>
        {mode === "swap" ? (
          <HomeSwapAction />
        ) : (
          // The form waiting on its data is drawn with the action's own label and button (A13).
          <ActionLoadingLabelContext.Provider value={getActionDescriptor("borrow", mode).primaryVerb}>
            <BorrowWorkspaceAction mode={mode} />
          </ActionLoadingLabelContext.Provider>
        )}
      </HomeWorkspaceCard>
    </main>
  )
}

/** Loads Borrow market state only when the selected action needs it. */
function BorrowWorkspaceAction({ mode }: { mode: Exclude<HomeMode, "swap"> }) {
  const session = useBorrowSessionContext()
  const [attempt, setAttempt] = useState(0)
  const load = useMarketsLoadState(session.availableCollateralPools.length > 0, attempt)

  // A failed read is the card's own state, not a full-page error inside the card (empty-states spec, state 5).
  if (load === "failed") return <ActionSessionUnavailable onRetry={() => setAttempt((n) => n + 1)} />
  // While the markets load, the form itself is drawn (its collateral card waits as empty boxes): a guest has no wallet
  // to read, and the generic "Loading wallet position" card without the Collateral box showed for ~1.5 s first.
  // One instance per tab: switching tabs starts that action fresh instead of carrying the last
  // tab's amount, stage or Review screen over.
  return (
    <ActionLoadingCollateralContext.Provider value="above">
      <BorrowActionPageClient key={mode} kind={mode} embedded layout="home" closeHref="/" />
    </ActionLoadingCollateralContext.Provider>
  )
}
