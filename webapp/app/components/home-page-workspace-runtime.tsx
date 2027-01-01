"use client"

import { useEffect, useState } from "react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import type { HomeMode } from "@/app/lib/home-view-model"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { HomeWorkspaceCard } from "@/app/components/home/home-workspace-card"
import { HomeSwapAction } from "@/app/components/home/home-swap-action"
import { HomeBorrowLoadingPanel } from "@/app/components/home/home-borrow-loading"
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

// The wait is the tab's own full form: one generic card here grew into two or three boxes once the code came in.
const BorrowActionPageClient = preloadedComponent(
  () => import("@/app/components/action-page/borrow-action-page-client").then((mod) => mod.BorrowActionPageClient),
  ({ kind }) => (kind === "supply" ? <ActionSessionLoading /> : <HomeBorrowLoadingPanel kind={kind} />),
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
  // The pool picked on one tab is the one the next tab opens on: each tab is its own form, remounted on a switch.
  const [pool, setPool] = useState<string | undefined>(undefined)
  const { t } = useTranslation()
  // `cacheComponents` keeps a visited page alive (hidden) in React Activity, so Home came back on the last tab with its receipt ("Remove successful" after Earn → Trade).
  const [visit, setVisit] = useState(0)
  useEffect(
    () => () => {
      setMode(initialMode)
      setPool(undefined)
      setVisit((n) => n + 1)
    },
    [initialMode],
  )

  return (
    <main className="bg-background">
      <h1 className="sr-only">{t("Swap")}</h1>
      <HomeWorkspaceCard key={visit} mode={mode} onModeChange={setMode}>
        {mode === "swap" ? (
          <HomeSwapAction />
        ) : (
          <ActionLoadingLabelContext.Provider value={getActionDescriptor("borrow", mode).primaryVerb}>
            <BorrowWorkspaceAction mode={mode} pool={pool} onPoolChange={setPool} />
          </ActionLoadingLabelContext.Provider>
        )}
      </HomeWorkspaceCard>
    </main>
  )
}

function BorrowWorkspaceAction({
  mode,
  pool,
  onPoolChange,
}: {
  mode: Exclude<HomeMode, "swap">
  pool?: string
  onPoolChange: (pool: string) => void
}) {
  const session = useBorrowSessionContext()
  const [attempt, setAttempt] = useState(0)
  const load = useMarketsLoadState(session.availableCollateralPools.length > 0, attempt)

  if (load === "failed") return <ActionSessionUnavailable onRetry={() => setAttempt((n) => n + 1)} />
  return (
    <ActionLoadingCollateralContext.Provider value="above">
      <BorrowActionPageClient
        key={mode}
        kind={mode}
        embedded
        layout="home"
        closeHref="/"
        keptMarketId={pool}
        onMarketChange={onPoolChange}
      />
    </ActionLoadingCollateralContext.Provider>
  )
}
