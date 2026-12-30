"use client"

import { endPushOfOtherWallet, forgetPush } from "@/app/lib/push/browser-subscription"
import { shouldUseOpenGateSession } from "@/app/lib/test-mode"
import { isJwtExpired } from "./token-expiry"
import { SIWE_PARKED_COOKIE } from "./parked"

/** Public client state. The bearer credential is deliberately not part of it. */
export type SiweSession = { wallet: string }
type SiweToken = { jwt: string; wallet: string }

const AUTH_EVENT_KEY = "avana.siwe.event.v2"
const LEGACY_STORAGE_KEY = "avana.siwe.token.v1"
const CHANNEL_NAME = "avana-auth"

let current: SiweSession | null = null
/** A sign-in this tab held that the server ended (its session expired): Ask AI asks for a new sign-in instead of going on as the browser's guest. */
let lapsed = false
let accessToken: SiweToken | null = null
let refreshPromise: Promise<string | null> | null = null
let channel: BroadcastChannel | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

/** Set while this browser holds a sign-in, so a reload after the session expired still asks for a new sign-in. Cleared by a sign-out or disconnect. */
const HELD_KEY = "avana.siwe.held"

function markHeld(held: boolean) {
  if (typeof window === "undefined") return
  try {
    if (held) window.localStorage.setItem(HELD_KEY, "1")
    else window.localStorage.removeItem(HELD_KEY)
  } catch {
    // Storage blocked: a reload after an expiry opens as the guest.
  }
}

function wasHeld(): boolean {
  try {
    return window.localStorage.getItem(HELD_KEY) === "1"
  } catch {
    return false
  }
}

function setLapsed(next: boolean) {
  if (lapsed === next) return
  lapsed = next
  emit()
}

function applySession(session: SiweSession | null) {
  const normalized = session ? { wallet: session.wallet.toLowerCase() } : null
  if (normalized) {
    setLapsed(false)
    markHeld(true)
  }
  if (current?.wallet === normalized?.wallet) return
  current = normalized
  if (!normalized || accessToken?.wallet !== normalized.wallet) accessToken = null
  emit()
}

function authChannel() {
  // Vitest files execute concurrently in one process; a real BroadcastChannel would make isolated test stores behave like tabs and clear each other.
  if (process.env.NODE_ENV === "test" || channel || typeof BroadcastChannel === "undefined") return channel
  channel = new BroadcastChannel(CHANNEL_NAME)
  channel.addEventListener("message", (event: MessageEvent<SiweSession | null>) => applySession(event.data))
  return channel
}

function broadcastSession(session: SiweSession | null) {
  authChannel()?.postMessage(session)
  try {
    window.localStorage.setItem(AUTH_EVENT_KEY, JSON.stringify({ session, at: Date.now() }))
  } catch {
    // Storage may be unavailable. BroadcastChannel remains the primary path.
  }
}

function handleStorage(event: StorageEvent) {
  if (event.key === LEGACY_STORAGE_KEY) {
    try {
      window.localStorage.removeItem(LEGACY_STORAGE_KEY)
      window.sessionStorage.removeItem(LEGACY_STORAGE_KEY)
    } catch {
      // Best-effort removal of the deprecated bearer persistence.
    }
    return
  }
  if (event.key !== AUTH_EVENT_KEY || !event.newValue) return
  try {
    const parsed = JSON.parse(event.newValue) as { session?: SiweSession | null }
    applySession(parsed.session ?? null)
  } catch {
    // Ignore malformed events from unrelated/old application code.
  }
}

if (typeof window !== "undefined") {
  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
    window.sessionStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Storage may be unavailable.
  }
  window.addEventListener("storage", handleStorage)
  authChannel()
}

export function hydrateSiweSession(session: SiweSession | null) {
  if (session) applySession(session)
  // The server found no session, but this browser held one that was never signed out: it expired between visits.
  // Set before the first read, during render, so no listener is told.
  else if (!current && !lapsed && !shouldUseOpenGateSession() && wasHeld()) lapsed = true
}

export function getSiweSession(): SiweSession | null {
  return current
}

/** Whether this tab's sign-in ended on the server (an expired session) and no sign-in or sign-out has followed. */
export function siweSessionLapsed(): boolean {
  return lapsed
}

/** Memory-only access-token snapshot for non-reactive adapters. */
export function getSiweToken(): SiweToken | null {
  if (accessToken && isJwtExpired(accessToken.jwt)) accessToken = null
  return accessToken
}

export function setSiweToken(jwt: string, wallet: string) {
  const session = { wallet: wallet.toLowerCase() }
  endPushOfOtherWallet(session.wallet)
  accessToken = { jwt, wallet: session.wallet }
  applySession(session)
  broadcastSession(session)
}

export function setSiweSession(wallet: string) {
  const session = { wallet: wallet.toLowerCase() }
  endPushOfOtherWallet(session.wallet)
  unpark()
  applySession(session)
  broadcastSession(session)
}

export function clearSiweToken() {
  accessToken = null
  refreshPromise = null
  setLapsed(false)
  markHeld(false)
  unpark()
  applySession(null)
  broadcastSession(null)
}

/** A disconnect keeps the sign-in: the page forgets the wallet, but the HttpOnly session stays until it expires, so reconnecting the same address does not ask for a signature again. */
const PARKED_KEY = "avana.siwe.parked"
/** The parked mark lives as long as the longest sign-in session can. */
const PARKED_MAX_AGE_S = 30 * 24 * 60 * 60

function writeParkedCookie(wallet: string | null) {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : ""
    document.cookie = wallet
      ? `${SIWE_PARKED_COOKIE}=${wallet}; Path=/; Max-Age=${PARKED_MAX_AGE_S}; SameSite=Lax${secure}`
      : `${SIWE_PARKED_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
  } catch {
    // Cookies blocked: the next page load may paint the parked wallet until it reconnects.
  }
}

function unpark() {
  if (typeof window === "undefined") return
  try {
    window.localStorage.removeItem(PARKED_KEY)
  } catch {
    // Storage blocked.
  }
  writeParkedCookie(null)
}

export function parkedSiweWallet(): string | null {
  try {
    return window.localStorage.getItem(PARKED_KEY)?.toLowerCase() || null
  } catch {
    return null
  }
}

export function parkSiweSession(): void {
  const wallet = current?.wallet ?? parkedSiweWallet()
  try {
    if (wallet) window.localStorage.setItem(PARKED_KEY, wallet)
  } catch {
    // Storage blocked: the next connect signs in again.
  }
  if (wallet) writeParkedCookie(wallet)
  accessToken = null
  refreshPromise = null
  setLapsed(false)
  markHeld(false)
  applySession(null)
  broadcastSession(null)
}

/** With no wallet connected, or another one, the session stays parked and nothing is signed in. */
export async function resumeSiweSession(connectedWallet: string | undefined): Promise<SiweSession | null> {
  const parked = parkedSiweWallet()
  if (!parked || !connectedWallet || connectedWallet.toLowerCase() !== parked) return null
  try {
    const response = await fetch("/api/siwe/token", { method: "POST", cache: "no-store" })
    if (!response.ok) {
      unpark()
      return null
    }
    const { token, wallet } = (await response.json()) as { token?: string; wallet?: string }
    if (!token || !wallet || wallet.toLowerCase() !== parked) {
      unpark()
      return null
    }
    unpark()
    setSiweToken(token, wallet)
    return { wallet: wallet.toLowerCase() }
  } catch {
    return null
  }
}

export async function signOutSiwe(everywhere = false): Promise<boolean> {
  try {
    const response = await fetch(everywhere ? "/api/siwe/logout-all" : "/api/siwe/logout", { method: "POST" })
    if (!response.ok) return false
    // Signed out: this browser stops getting the wallet's notifications.
    await forgetPush()
    clearSiweToken()
    return true
  } catch {
    return false
  }
}

export function subscribeSiwe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export async function fetchSiweAccessToken(forceRefresh = false): Promise<string | null> {
  const cached = getSiweToken()
  if (!forceRefresh && cached) return cached.jwt
  if (!current) return null
  if (refreshPromise) return refreshPromise

  // Open-gate has a memory JWT from `/api/siwe/dev-token`, not an `avana_siwe` cookie.
  const openGate = shouldUseOpenGateSession()
  const refreshUrl = openGate ? "/api/siwe/dev-token" : "/api/siwe/token"

  refreshPromise = fetch(refreshUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
  })
    .then(async (response) => {
      if (response.status === 401) {
        if (!openGate) {
          if (current) setLapsed(true)
          applySession(null)
          broadcastSession(null)
        }
        return null
      }
      if (!response.ok) throw new Error(`Could not refresh wallet session (${response.status}).`)
      const next = (await response.json()) as { token: string; wallet: string }
      if (!current) return null
      if (next.wallet.toLowerCase() !== current.wallet) {
        applySession(null)
        broadcastSession(null)
        return null
      }
      accessToken = { jwt: next.token, wallet: current.wallet }
      return next.token
    })
    // Never reject: Convex pauses its socket while it awaits this token and only resumes it on success (authentication_manager.setConfig has no catch), so a network blip or a 5xx here left every signed-in query hanging until a reload.
    .catch(() => getSiweToken()?.jwt ?? null)
    .finally(() => {
      refreshPromise = null
    })

  return refreshPromise
}
