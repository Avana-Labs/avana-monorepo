"use client"

import type { ReactNode } from "react"
import { ConvexProviderWithAuth, ConvexReactClient, useConvex } from "convex/react"
import { useConvexSiweAuth } from "@/app/lib/siwe/use-siwe-auth"
import { currentNetworkMode } from "@/app/lib/network-mode/client"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import { getSandboxConvexClient } from "@/app/lib/sandbox-mode/convex-client"
import { CONVEX_CLIENT_OPTIONS } from "@/app/lib/convex/client-options"
import { parkWhileHidden } from "@/app/lib/convex/park-hidden-socket"

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
let sharedClient: ConvexReactClient | null = null
let offlineClient: ConvexReactClient | null = null
// Never answers: a chain mode this build has no deployment for keeps its reads loading.
const OFFLINE_CONVEX_URL = "http://127.0.0.1:0"


/**
 * The ONE browser Convex client for SIWE-authenticated surfaces. Every provider that used to
 * `new ConvexReactClient(url)` at module scope opened its own WebSocket + auth handshake; the
 * gate, the liquidity ledger and the session tree now share a single socket and a single
 * `setAuth` so the second/third subtree to mount starts already authenticated.
 *
 * Lives in its own lazily-imported module so guests never pull `convex/react` into the layout
 * chunk — only signed-in branches import this file.
 */
export function getSiweConvexClient(): ConvexReactClient | null {
  // Network modes: a Sandbox page reads the tab's Sandbox engine; a chain mode without a
  // deployment in this build reads nothing.
  const mode = currentNetworkMode()
  if (mode === "sandbox") return getSandboxConvexClient()
  if (mode && !isNetworkModeDeployed(mode)) {
    offlineClient ??= new ConvexReactClient(OFFLINE_CONVEX_URL, CONVEX_CLIENT_OPTIONS)
    return offlineClient
  }
  if (!convexUrl || !/^https?:\/\//.test(convexUrl)) return null
  if (!sharedClient) {
    sharedClient = new ConvexReactClient(convexUrl, CONVEX_CLIENT_OPTIONS)
    // A hidden tab gives its socket back after five minutes (park-hidden-socket.ts).
    parkWhileHidden(sharedClient)
  }
  return sharedClient
}

/**
 * Mounts `ConvexProviderWithAuth` (SIWE JWT) over `children` unless an ancestor already
 * provides a Convex client — nesting a second provider would re-run auth and remount every
 * query subscription below it. Safe to wrap any signed-in subtree that calls `useQuery`.
 */
export function SiweConvexProvider({ children }: { children: ReactNode }) {
  // `useConvex` is typed non-null but is a bare `useContext` — undefined when no provider.
  const inherited = useConvex() as ConvexReactClient | undefined
  const client = getSiweConvexClient()
  if (inherited || !client) return <>{children}</>
  return (
    <ConvexProviderWithAuth client={client} useAuth={useConvexSiweAuth}>
      {children}
    </ConvexProviderWithAuth>
  )
}
