/** Link guards shared by every page: same-origin return paths and external https links. */
import { readActionAddress } from "@/app/lib/action-system/action-words"

const INTERNAL_BASE = "https://avana.invalid"
// Browsers read "\" as "/" and strip tab, CR and LF from URLs, so "/\evil.example" and "/\t/evil.example" both resolve to another origin.
function hasUnsafePathChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f || code === 0x5c) return true
  }
  return false
}

function isRootRelative(value: string): boolean {
  return value.startsWith("/") && !value.startsWith("//") && !hasUnsafePathChar(value)
}

/** A same-origin path from an untrusted query value, or null. */
export function safeInternalHref(value: string | null | undefined): string | null {
  if (!value || !isRootRelative(value)) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(value)
  } catch {
    return null
  }
  if (!isRootRelative(decoded)) return null
  let url: URL
  try {
    url = new URL(value, INTERNAL_BASE)
  } catch {
    return null
  }
  if (url.origin !== INTERNAL_BASE) return null
  // The URL parser resolves dot segments, so "/.//host" and "/%2e//host" come out as the off-site "//host": check what is returned too.
  const href = `${url.pathname}${url.search}${url.hash}`
  let decodedHref: string
  try {
    decodedHref = decodeURIComponent(href)
  } catch {
    return null
  }
  return isRootRelative(href) && isRootRelative(decodedHref) ? href : null
}

/** Those open only from inside the app (lib/opened-from-app.ts), so a `return` in an outside link must not name one: Close would open it from inside. The plain Swap form (/actions/swap, /?action=swap) is a page like any other. */
export function opensAction(href: string): boolean {
  try {
    const url = new URL(href, INTERNAL_BASE)
    const path = decodeURIComponent(url.pathname)
    if (/^\/+actions\/+swap\/*$/i.test(path)) return url.search !== ""
    if (path === "/" && url.searchParams.get("action") === "swap") return [...url.searchParams.keys()].some((key) => key !== "action")
    if (readActionAddress(`${path.replace(/\/{2,}/g, "/").toLowerCase()}${url.search}`)) return true
    return /^\/+actions(?:\/|$)/i.test(path) || (/^\/+umbrella\/*$/i.test(path) && url.searchParams.has("amount"))
  } catch {
    return true
  }
}

export function isSafeExternalUrl(value: string | null | undefined): value is string {
  if (!value) return false
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return url.protocol === "https:" && url.hostname.length > 0 && !url.username && !url.password
}

/** Opens a safe external URL in a new tab with no opener and no referrer; ignores anything else. */
export function openExternal(value: string | null | undefined): void {
  if (!isSafeExternalUrl(value)) return
  window.open(value, "_blank", "noopener,noreferrer")
}
