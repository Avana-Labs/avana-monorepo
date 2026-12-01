/**
 * Storage helpers for sandbox session caches that never throw. Session persistence runs on
 * every action and on hydrate; a single corrupt/old value or a quota / private-mode error must
 * degrade gracefully instead of crashing the page.
 *
 * Backed by sessionStorage: a sandbox session belongs to one browser tab and resets when the
 * tab closes, so product state must never outlive it (it used to live in localStorage, which
 * resurfaced a previous visit's rewards and balances on the next one).
 */

function sessionStore(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/** Removes product-session caches that older builds left in localStorage. */
export function purgeLegacyLocalSessionCaches(): void {
  if (typeof window === "undefined") return
  try {
    const store = window.localStorage
    for (const key of Object.keys(store)) {
      if (/^avana[.:-].*session/i.test(key)) store.removeItem(key)
    }
  } catch {
    // Storage blocked — nothing to purge.
  }
}

function safeGetItem(key: string): string | null {
  try {
    return sessionStore()?.getItem(key) ?? null
  } catch {
    return null
  }
}

export function safeSetItem(key: string, value: string): void {
  try {
    sessionStore()?.setItem(key, value)
  } catch {
    // QuotaExceededError, Safari private mode, or storage disabled — skip persistence.
  }
}

export function safeRemoveItem(key: string): void {
  try {
    sessionStore()?.removeItem(key)
  } catch {
    // ignore
  }
}

/** Parse a persisted value; a missing or corrupt one is dropped and `fallback()` used. */
export function safeReadParsed<T>(key: string, parse: (raw: string) => T, fallback: () => T): T {
  const raw = safeGetItem(key)
  if (raw == null) return fallback()
  try {
    return parse(raw)
  } catch {
    safeRemoveItem(key)
    return fallback()
  }
}
