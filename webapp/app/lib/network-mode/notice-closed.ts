import type { NetworkModeId } from "./modes"

/**
 * The networks whose notice this browser closed, kept per network so closing the Sandbox notice leaves the Sepolia
 * one showing. A plain module: the root layout's inline script and the client strip both read it.
 */
export const NETWORK_NOTICE_CLOSED_STORAGE_KEY = "avana.network-notice.closed"
/** On <html>, the closed networks, space separated: globals.css hides their strip before the page paints. */
export const NETWORK_NOTICE_CLOSED_ATTRIBUTE = "data-network-notice-closed"

export function parseClosedNetworkNotices(raw: string | null): readonly string[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : []
  } catch {
    return []
  }
}

export function readClosedNetworkNotices(): readonly string[] {
  try {
    return parseClosedNetworkNotices(window.localStorage.getItem(NETWORK_NOTICE_CLOSED_STORAGE_KEY))
  } catch {
    return []
  }
}

/** Remembers that this browser closed `mode`'s notice, and marks <html> so a later paint hides it too. */
export function writeClosedNetworkNotice(mode: NetworkModeId): readonly string[] {
  const closed = readClosedNetworkNotices()
  const next = closed.includes(mode) ? closed : [...closed, mode]
  try {
    window.localStorage.setItem(NETWORK_NOTICE_CLOSED_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Private mode without storage: the notice stays closed for this page only.
  }
  document.documentElement.setAttribute(NETWORK_NOTICE_CLOSED_ATTRIBUTE, next.join(" "))
  return next
}

/** Inline <head> script (before first paint): copies the closed networks onto <html>. */
export function networkNoticeClosedBootstrapScript(): string {
  return `(function(){try{var c=JSON.parse(localStorage.getItem(${JSON.stringify(
    NETWORK_NOTICE_CLOSED_STORAGE_KEY,
  )})||"[]");if(Array.isArray(c)&&c.length)document.documentElement.setAttribute(${JSON.stringify(
    NETWORK_NOTICE_CLOSED_ATTRIBUTE,
  )},c.join(" "))}catch(e){}})();`
}
