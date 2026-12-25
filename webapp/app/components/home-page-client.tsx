"use client"

import { lazy, Suspense } from "react"
import { useSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { shouldUseOpenGateSession } from "@/app/lib/test-mode"
import { HomePageGuestWorkspace, HomeWorkspaceLoading } from "./home-page-guest-workspace"

// Signed-in and development sessions come from the layout.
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
