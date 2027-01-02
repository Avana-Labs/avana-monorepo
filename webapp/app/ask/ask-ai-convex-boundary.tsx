"use client"

import { startTransition, useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react"
import type { FunctionReference, FunctionReturnType } from "convex/server"
import { fetchSiweAccessToken, getSiweSession, siweSessionLapsed, subscribeSiwe } from "@/app/lib/siwe/auth-store"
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
import { AskAISignInAgain } from "./components/ask-ai-sign-in-again"
import { CONVEX_CLIENT_OPTIONS } from "@/app/lib/convex/client-options"
import { parkWhileHidden } from "@/app/lib/convex/park-hidden-socket"

// Guest-session failures in plain words; never the raw status code.
const GUEST_SESSION_ERRORS = {
  unavailable: "Ask AI is temporarily unavailable. Try again in a moment.",
  not_configured: "Ask AI is not set up on this server yet. Contact Avana Support.",
  // The bot check refused this browser: no Retry, which would be refused the same way. Its words are the server's own.
  refused: "Ask AI is temporarily unavailable. Try again in a moment.",
} as const
type GuestSessionError = keyof typeof GUEST_SESSION_ERRORS
export const GUEST_SESSION_WAIT_MS = 15_000

const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL
const askAIConvexClient = convexUrl && /^https?:\/\//.test(convexUrl) ? new ConvexReactClient(convexUrl, CONVEX_CLIENT_OPTIONS) : null
if (askAIConvexClient) parkWhileHidden(askAIConvexClient)

export function askAIBackendClient(): ConvexReactClient | null {
  const mode = currentNetworkMode()
  const pageClientServesAsk = mode !== null && mode !== "sandbox" && isNetworkModeDeployed(mode)
  return pageClientServesAsk && getSiweSession() ? getSiweConvexClient() : askAIConvexClient
}

async function sessionToken(forceRefreshToken: boolean): Promise<string | null> {
  // A wallet session asks as that wallet only. Its token missing (an expired session) never turns it into this browser's guest, with the guest's chats and the guest's 50: the page asks for a new sign-in instead.
  if (getSiweSession()) return await fetchSiweAccessToken(forceRefreshToken).catch(() => null)
  if (siweSessionLapsed()) return null
  const current = getAskAIGuestToken()
  if (current && !forceRefreshToken) return current.jwt
  return (await refreshAskAIGuestToken()) ?? current?.jwt ?? null
}

/** One call to Ask AI's backend that does not need the page: dictation goes on while the person is on another page or tab, where the page's own connection is signed out (its provider is gone) or parked (park-hidden-socket.ts). */
export async function askAIDetachedAction<Action extends FunctionReference<"action">>(
  action: Action,
  args: Action["_args"],
): Promise<FunctionReturnType<Action> | null> {
  if (!askAIConvexClient || !convexUrl) return null
  const token = await sessionToken(false)
  if (!token) return null
  const { ConvexHttpClient } = await import("convex/browser")
  const client = new ConvexHttpClient(convexUrl)
  client.setAuth(token)
  return await client.action(action, args)
}

function useSessionLapsed(): boolean {
  return useSyncExternalStore(subscribeSiwe, siweSessionLapsed, () => false)
}

function useAskAIAuth() {
  const guest = useAskAIGuestToken()
  const siwe = useLiveSiweToken()
  const wallet = siwe?.wallet ?? null
  // Convex calls this before the token expires (forceRefreshToken) and after any auth-expired error. A new one for each wallet: a sign-in asks as the wallet at once, and a sign-out goes back to this browser's same guest.
  const fetchAccessToken = useCallback(
    ({ forceRefreshToken }: { forceRefreshToken: boolean }) => sessionToken(forceRefreshToken),
    [wallet],
  )
  const isAuthenticated = siwe != null || guest != null || getSiweSession() != null
  return { isLoading: false, isAuthenticated, fetchAccessToken }
}

export function AskAIConvexBoundary({ children }: { children: ReactNode }) {
  const guest = useAskAIGuestToken()
  const siwe = useLiveSiweToken()
  const mode = useNetworkMode()
  // In Sandbox (the tab's simulated engine) or on a chain without a deployment in this build, Ask opens its own connection, signed in or as a guest.
  const pageClientServesAsk = mode !== null && mode !== "sandbox" && isNetworkModeDeployed(mode)
  const hasValidSiwe = Boolean(siwe) && pageClientServesAsk
  const lapsed = useSessionLapsed()
  const [loading, setLoading] = useState(() => Boolean(askAIConvexClient && !getSiweSession() && !guest))
  const { t } = useTranslation()
  const [error, setError] = useState<GuestSessionError | null>(null)
  // What the bot check said when it refused this browser, shown as it is.
  const [refusal, setRefusal] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // A refused browser keeps the page's own empty view until the person does something, then sees why Ask AI cannot answer.
  const [refusalSeen, setRefusalSeen] = useState(false)

  useEffect(() => {
    if (!askAIConvexClient || getSiweSession() || getAskAIGuestToken()) {
      setLoading(false)
      return
    }
    const controller = new AbortController()
    // A session request that never answers shows the retry instead of the loading view forever.
    let timedOut = false
    const timer = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, GUEST_SESSION_WAIT_MS)
    void fetch("/api/ask-ai/session", { method: "POST", signal: controller.signal })
      .then(async (response) => {
        // Signed in on the server, not yet on this page: Ask goes on with the wallet once the page has it.
        if (response.status === 409) return
        if (response.status === 403) {
          const body = (await response.json().catch(() => null)) as { error?: unknown } | null
          setRefusal(typeof body?.error === "string" && body.error.trim() ? body.error : null)
          setError("refused")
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
        if (controller.signal.aborted && !timedOut) return
        setError("unavailable")
      })
      .finally(() => {
        window.clearTimeout(timer)
        // A transition: the whole of Ask AI mounts here, and as an urgent update it rendered as one long task on a phone.
        if (!controller.signal.aborted || timedOut) startTransition(() => setLoading(false))
      })
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [attempt])

  // Signed-in Ask keeps AvanaSessionProviders (and its Convex client) mounted above this boundary.
  if (hasValidSiwe) return <>{children}</>
  // A sign-in that ended asks for a new one: never this browser's guest, with other chats and another 50.
  if (lapsed && !siwe) return <AskAISignInAgain />
  const shownError: GuestSessionError | null = askAIConvexClient ? error : "not_configured"
  const refusedUnseen = !loading && shownError === "refused" && !refusalSeen
  if (loading || refusedUnseen) {
    const see = refusedUnseen ? () => setRefusalSeen(true) : undefined
    // One tree for both, so the empty view stays in place (never drawn again) when the refusal comes.
    return (
      <div className="contents" onPointerDownCapture={see} onKeyDownCapture={see} onInputCapture={see}>
        <AskAILoadingBody quiet={refusedUnseen} />
      </div>
    )
  }
  if (shownError) {
    return (
      <main className="flex min-h-[50vh] flex-col items-center justify-center gap-4 px-6 text-sm text-muted-foreground">
        <p role="alert">{shownError === "refused" && refusal ? refusal : t(GUEST_SESSION_ERRORS[shownError])}</p>
        {shownError === "not_configured" || shownError === "refused" ? null : (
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
