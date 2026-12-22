"use client"

import { useCallback, useEffect, useState, type ReactNode } from "react"
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react"
import { fetchSiweAccessToken, getSiweSession } from "@/app/lib/siwe/auth-store"
import { useLiveSiweToken } from "@/app/lib/siwe/use-siwe-auth"
import {
  getAskAIGuestToken,
  refreshAskAIGuestToken,
  setAskAIGuestToken,
  useAskAIGuestToken,
  type AskAIGuestToken,
} from "@/app/lib/ask-ai/guest-auth-store"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { currentNetworkMode, useNetworkMode } from "@/app/lib/network-mode/client"
import { getSiweConvexClient } from "@/app/lib/convex/siwe-convex-provider"
import { isNetworkModeDeployed } from "@/app/lib/network-mode/modes"
import { AskAILoadingBody } from "./components/ask-ai-skeleton"
import { CONVEX_CLIENT_OPTIONS } from "@/app/lib/convex/client-options"
import { parkWhileHidden } from "@/app/lib/convex/park-hidden-socket"

// Guest-session failures in plain words; the route's 429 is a real per-network budget, 503 means
// the shared limiter is unavailable. Never surface the raw status code.
// "not_configured" is a server without the settings Ask AI needs (no Convex URL in this build, no signing key): it says
// so instead of failing silently, and retrying cannot help.
const GUEST_SESSION_ERRORS = {
  limited: "Too many new Ask AI sessions from this network. Try again later.",
  unavailable: "Ask AI is temporarily unavailable. Try again in a moment.",
  not_configured: "Ask AI is not set up on this server yet. Contact Avana Support.",
} as const
type GuestSessionError = keyof typeof GUEST_SESSION_ERRORS

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
const askAIConvexClient = convexUrl && /^https?:\/\//.test(convexUrl) ? new ConvexReactClient(convexUrl, CONVEX_CLIENT_OPTIONS) : null
// A hidden tab gives its socket back after five minutes (park-hidden-socket.ts).
if (askAIConvexClient) parkWhileHidden(askAIConvexClient)

/** The client Ask AI's calls go to, as the boundary below picks it: the page's on a deployed chain with a wallet session, else Ask's own. */
export function askAIBackendClient(): ConvexReactClient | null {
  const mode = currentNetworkMode()
  const pageClientServesAsk = mode !== null && mode !== "sandbox" && isNetworkModeDeployed(mode)
  return pageClientServesAsk && getSiweSession() ? getSiweConvexClient() : askAIConvexClient
}

function useAskAIAuth() {
  const guest = useAskAIGuestToken()
  const siwe = useLiveSiweToken()
  // Convex calls this before the token expires (forceRefreshToken) and after any auth-expired
  // error. Reading the stores here (rather than closing over a snapshot) keeps it current, and
  // re-minting on refresh is what stops a guest session from silently dropping at the 1h TTL.
  const fetchAccessToken = useCallback(async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
    // A wallet session whose token cannot be fetched (an expired cookie, a session from another network) asks as a
    // guest instead of leaving Ask AI signed out, where every read fails.
    if (getSiweSession()) {
      const walletToken = await fetchSiweAccessToken(forceRefreshToken).catch(() => null)
      if (walletToken) return walletToken
    }
    const current = getAskAIGuestToken()
    if (current && !forceRefreshToken) return current.jwt
    return (await refreshAskAIGuestToken()) ?? current?.jwt ?? null
  }, [])
  const isAuthenticated = siwe != null || guest != null || getSiweSession() != null
  return { isLoading: false, isAuthenticated, fetchAccessToken }
}

export function AskAIConvexBoundary({ children }: { children: ReactNode }) {
  const guest = useAskAIGuestToken()
  const siwe = useLiveSiweToken()
  const mode = useNetworkMode()
  // Ask AI's conversations live on the Avana backend whatever the network: the page's own Convex
  // client is reused only on a deployed chain. In Sandbox (the tab's simulated engine) or on a chain
  // without a deployment in this build, Ask opens its own connection, signed in or as a guest.
  const pageClientServesAsk = mode !== null && mode !== "sandbox" && isNetworkModeDeployed(mode)
  const hasValidSiwe = Boolean(siwe) && pageClientServesAsk
  const [loading, setLoading] = useState(() => Boolean(askAIConvexClient && !getSiweSession() && !guest))
  const { t } = useTranslation()
  const [error, setError] = useState<GuestSessionError | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!askAIConvexClient || getSiweSession() || getAskAIGuestToken()) {
      setLoading(false)
      return
    }
    const controller = new AbortController()
    void fetch("/api/ask-ai/session", { method: "POST", signal: controller.signal })
      .then(async (response) => {
        if (response.status === 429) {
          setError("limited")
          return
        }
        if (response.status === 503) {
          const body = (await response.json().catch(() => null)) as { code?: string } | null
          setError(body?.code === "not_configured" ? "not_configured" : "unavailable")
          return
        }
        if (!response.ok) throw new Error(`Guest session failed (${response.status})`)
        const token = (await response.json()) as AskAIGuestToken
        setAskAIGuestToken(token)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setError("unavailable")
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [attempt])

  // Signed-in Ask keeps AvanaSessionProviders (and its Convex client) mounted above
  // this boundary. Nesting another ConvexProviderWithAuth would remount queries and
  // fight the parent auth — just use the existing tree.
  if (hasValidSiwe) return <>{children}</>
  if (loading) return <AskAILoadingBody />
  const shownError: GuestSessionError | null = askAIConvexClient ? error : "not_configured"
  if (shownError) {
    return (
      <main className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-sm text-muted-foreground">
        <p role="alert">{t(GUEST_SESSION_ERRORS[shownError])}</p>
        {shownError === "not_configured" ? null : (
          <button
            type="button"
            onClick={() => {
              setError(null)
              setLoading(true)
              setAttempt((current) => current + 1)
            }}
            className="inline-flex h-10 items-center justify-center rounded-full bg-brand px-5 text-[14px] text-white hover:bg-brand/90"
          >
            {t("Retry")}
          </button>
        )}
      </main>
    )
  }
  return (
    <ConvexProviderWithAuth client={askAIConvexClient!} useAuth={useAskAIAuth}>
      {children}
    </ConvexProviderWithAuth>
  )
}
