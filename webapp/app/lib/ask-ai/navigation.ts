import { opensAction, safeInternalHref } from "@/app/lib/safe-links"

export function askAIHref(returnHref: string) {
  return `/ask?return=${encodeURIComponent(returnHref)}`
}

/** Where closing Ask AI goes: the launch route, or home for anything unsafe. */
export function resolveAskAICloseHref(returnHref: string | null | undefined) {
  const href = safeInternalHref(returnHref)
  if (!href || href.startsWith("/ask") || opensAction(href)) return "/"
  return href
}
