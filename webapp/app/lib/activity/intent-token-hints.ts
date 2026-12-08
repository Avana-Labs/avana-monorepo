"use client"

import { useSyncExternalStore } from "react"

/**
 * The token (and amount) of a transaction this browser sent, by hash: what an in-flight Activity row shows until the
 * indexer names it ("Supply GHO", the GHO icon). services/convex keeps no amount or token for an intent (REQ-ARCH-140),
 * so the hint stays in this browser. The success receipt writes it.
 */
export type IntentTokenHint = {
  symbol: string
  /** The second token of a pair (an LP pool, a Loop). */
  pairSymbol?: string
  /** The amount as the receipt shows it ("100 GHO"). */
  amountLabel?: string
}

const STORAGE_KEY = "avana:intent-token-hints"
const MAX_HINTS = 50

type Stored = Record<string, IntentTokenHint & { at: number }>

const EMPTY: Readonly<Record<string, IntentTokenHint>> = Object.freeze({})
let cache: Readonly<Record<string, IntentTokenHint>> | null = null
const listeners = new Set<() => void>()

function read(): Readonly<Record<string, IntentTokenHint>> {
  if (cache) return cache
  if (typeof window === "undefined") return EMPTY
  try {
    const parsed = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "{}") as unknown
    cache = parsed && typeof parsed === "object" ? (parsed as Stored) : EMPTY
  } catch {
    cache = EMPTY
  }
  return cache
}

function notify() {
  for (const listener of listeners) listener()
}

/** Remembers the token of a sent transaction. Best effort: storage may be full or blocked. */
export function rememberIntentToken(txHash: string, hint: IntentTokenHint): void {
  if (typeof window === "undefined" || !txHash || !hint.symbol) return
  const hash = txHash.toLowerCase()
  const current = read() as Stored
  const prior = current[hash]
  if (
    prior &&
    prior.symbol === hint.symbol &&
    prior.pairSymbol === hint.pairSymbol &&
    prior.amountLabel === hint.amountLabel
  ) {
    return
  }
  const entries = Object.entries({ ...current, [hash]: { ...hint, at: Date.now() } })
    .sort((a, b) => (b[1].at ?? 0) - (a[1].at ?? 0))
    .slice(0, MAX_HINTS)
  cache = Object.fromEntries(entries)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  } catch {
    // Kept in memory for this tab.
  }
  notify()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return
    cache = null
    listener()
  }
  window.addEventListener("storage", onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", onStorage)
  }
}

/** The remembered tokens by lowercase hash; re-renders when one is added (here or in another tab). */
export function useIntentTokenHints(): Readonly<Record<string, IntentTokenHint>> {
  return useSyncExternalStore(subscribe, read, () => EMPTY)
}

/** Test hook: forget every hint. */
export function resetIntentTokenHintsForTests(): void {
  cache = null
  if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY)
  notify()
}
