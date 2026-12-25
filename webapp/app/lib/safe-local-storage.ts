/** localStorage helpers that never throw. */

function safeGetItem(key: string): string | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function safeSetItem(key: string, value: string): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // QuotaExceededError, Safari private mode, or storage disabled — skip persistence.
  }
}

export function safeRemoveItem(key: string): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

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
