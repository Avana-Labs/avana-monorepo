import type { LanguageCode } from "@/app/components/display-preferences"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"

/**
 * The viewer's language, where the server can read it. localStorage keeps the same value under the same name and stays
 * the browser's record; the cookie is its copy for the first HTML, so a French viewer's page is rendered in French
 * (words and digits) instead of in English and switched after it loads.
 */
export const LANGUAGE_COOKIE = "avana-language"

const ONE_YEAR_SECONDS = 31_536_000

/** The language a cookie or stored value names, or English for a missing or unknown one. */
export function languageFromCookie(value: string | null | undefined): LanguageCode {
  return value && Object.prototype.hasOwnProperty.call(LANGUAGE_HTML_LANG, value) ? (value as LanguageCode) : "EN"
}

/** The language cookie in this browser, or null when there is none (or no document). */
export function readLanguageCookie(): LanguageCode | null {
  if (typeof document === "undefined") return null
  const entry = document.cookie.split("; ").find((part) => part.startsWith(`${LANGUAGE_COOKIE}=`))
  if (!entry) return null
  const value = entry.slice(LANGUAGE_COOKIE.length + 1)
  return Object.prototype.hasOwnProperty.call(LANGUAGE_HTML_LANG, value) ? (value as LanguageCode) : null
}

/** Keep the cookie in step with the chosen language. Not HttpOnly: the browser writes it, and it names no account. */
export function writeLanguageCookie(language: LanguageCode): void {
  if (typeof document === "undefined") return
  if (readLanguageCookie() === language) return
  const secure = typeof window !== "undefined" && window.location.protocol === "https:" ? "; Secure" : ""
  document.cookie = `${LANGUAGE_COOKIE}=${language}; Path=/; Max-Age=${ONE_YEAR_SECONDS}; SameSite=Lax${secure}`
}
