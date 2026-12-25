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
