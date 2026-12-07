"use client"

import { lazy, Suspense } from "react"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { shouldUseOpenGateSession } from "@/app/lib/test-mode"
import { HomePageGuestWorkspace, HomeWorkspaceLoading } from "./home-page-guest-workspace"

// Signed-in and development sessions come from the layout. The guest's initial
// preview renders directly from oracle prices until a product runtime is needed.
//
// React.lazy, not Next's dynamic(): a server-rendered dynamic() lists the runtime's chunks with this component, so
// every visitor downloaded the whole workspace (wallet sessions, the Sandbox engines, viem) before the page's text
// painted. A lazy import is fetched only when a signed-in session renders it.
const HomePageWorkspaceRuntime = lazy(async () => ({
  default: (await import("@/app/components/home-page-workspace-runtime")).HomePageWorkspaceRuntime,
}))

export function HomePageClient() {
  const { isSignedIn } = useSiweAuth()
  if (!isSignedIn && !shouldUseOpenGateSession()) return <HomePageGuestWorkspace />
  return (
    <Suspense fallback={<HomeWorkspaceLoading mode="swap" />}>
      <HomePageWorkspaceRuntime />
    </Suspense>
  )
}
