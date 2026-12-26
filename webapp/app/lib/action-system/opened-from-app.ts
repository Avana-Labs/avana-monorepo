/** Whether a request for an action page was started inside Avana (an action's link works only when we open it, so a link in a message or on another site can never put a prefilled deposit in front of someone). */
export function openedFromApp(headers: Pick<Headers, "get">): boolean {
  const site = headers.get("sec-fetch-site")
  if (site) return site === "same-origin"
  const referer = headers.get("referer")
  const host = headers.get("host")
  if (!referer || !host) return false
  try {
    return new URL(referer).host === host
  } catch {
    return false
  }
}

const OPENED_KEY = "avana.opened-actions"
const MAX_OPENED = 20

/** The action addresses this tab opened from inside the app: a reload of one opens it again. */
export function openedActionsHere(): string[] {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(OPENED_KEY) ?? "[]")
    return Array.isArray(stored) ? stored.filter((href) => typeof href === "string") : []
  } catch {
    return []
  }
}

/** Notes an action address as opened from inside the app in this tab. */
export function rememberOpenedAction(href: string) {
  try {
    const next = [...openedActionsHere().filter((entry) => entry !== href), href].slice(-MAX_OPENED)
    window.sessionStorage.setItem(OPENED_KEY, JSON.stringify(next))
  } catch {
    // Storage blocked: a reload of this page then reads as an outside link.
  }
}
