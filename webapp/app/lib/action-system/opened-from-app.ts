/**
 * Whether a request for an action page was started inside Avana (Josue, 24 Dec: an action's link works only when we
 * open it, so a link in a message or on another site can never put a prefilled deposit in front of someone).
 *
 * Browsers set `Sec-Fetch-Site` themselves and no page can change it: `same-origin` covers a click in the app, a link
 * opened from it in a new tab and the app's own page reads. A typed address reads `none` and another site's link
 * `cross-site`. A browser too old to send it is read by its Referer.
 */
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
