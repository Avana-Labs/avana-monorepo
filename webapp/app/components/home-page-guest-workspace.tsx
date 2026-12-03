"use client"

import { lazy, Suspense, useState, type ComponentProps } from "react"
import { HomeSwapAction } from "./home/home-swap-action"
import { HomeWorkspaceCard } from "./home/home-workspace-card"
import { ActionSessionLoading } from "./action-page/action-session-loading"

type HomeMode = ComponentProps<typeof HomeWorkspaceCard>["mode"]

const HomePageGuestRuntime = lazy(async () => ({
  default: (await import("./home-page-guest-runtime")).HomePageGuestRuntime,
}))

/** The guest swap preview uses oracle prices without starting a wallet session. */
export function HomePageGuestWorkspace() {
  const [mode, setMode] = useState<HomeMode>("swap")

  // Once a product tab is requested, keep the normal workspace mounted so its
  // sessions and tab switching have exactly the same lifetime as before.
  if (mode !== "swap") {
    return (
      <Suspense
        fallback={
          <main className="bg-background">
            <h1 className="sr-only">Avana workspace</h1>
            <HomeWorkspaceCard mode={mode} onModeChange={setMode}>
              <ActionSessionLoading />
            </HomeWorkspaceCard>
          </main>
        }
      >
        <HomePageGuestRuntime initialMode={mode} />
      </Suspense>
    )
  }

  return (
    <main className="bg-background">
      <h1 className="sr-only">Avana workspace</h1>
      <HomeWorkspaceCard mode={mode} onModeChange={setMode}>
        <HomeSwapAction />
      </HomeWorkspaceCard>
    </main>
  )
}
