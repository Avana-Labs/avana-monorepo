import type { LanguageCode } from "@/app/components/display-preferences"
import { LANGUAGE_COOKIE, languageFromCookie, readLanguageCookie } from "@/app/lib/i18n/language-cookie"
import type { TranslationDictionary } from "@/app/lib/i18n/types"

/**
 * Per-locale lazy loading. Each language is its own chunk (see ./locales/*), so a
 * viewer downloads ONLY their active language.
 * English is the source language (t(key) === key), so it ships zero locale data.
 *
 * The page's own language (the one the server rendered, from the language cookie) is in memory before the first
 * render: the server imports it, and the browser starts its download as this module loads and holds hydration until
 * it lands (DisplayPreferencesProvider), so the first HTML and the hydrated page are both in that language. A language
 * picked later falls back to English until its chunk lands, then every mounted useTranslation re-renders translated.
 */
const LOADERS: Partial<Record<LanguageCode, () => Promise<{ default: TranslationDictionary }>>> = {
  ZH: () => import("@/app/lib/i18n/locales/zh"),
  ES: () => import("@/app/lib/i18n/locales/es"),
  AR: () => import("@/app/lib/i18n/locales/ar"),
  DE: () => import("@/app/lib/i18n/locales/de"),
  HI: () => import("@/app/lib/i18n/locales/hi"),
  TR: () => import("@/app/lib/i18n/locales/tr"),
  NL: () => import("@/app/lib/i18n/locales/nl"),
  FR: () => import("@/app/lib/i18n/locales/fr"),
  ID: () => import("@/app/lib/i18n/locales/id"),
  JA: () => import("@/app/lib/i18n/locales/ja"),
  KO: () => import("@/app/lib/i18n/locales/ko"),
  PT: () => import("@/app/lib/i18n/locales/pt"),
  RU: () => import("@/app/lib/i18n/locales/ru"),
  ZH_TW: () => import("@/app/lib/i18n/locales/zh-tw"),
  BN: () => import("@/app/lib/i18n/locales/bn"),
  UR: () => import("@/app/lib/i18n/locales/ur"),
  FA: () => import("@/app/lib/i18n/locales/fa"),
  SW: () => import("@/app/lib/i18n/locales/sw"),
  VI: () => import("@/app/lib/i18n/locales/vi"),
  HA: () => import("@/app/lib/i18n/locales/ha"),
  IT: () => import("@/app/lib/i18n/locales/it"),
  TH: () => import("@/app/lib/i18n/locales/th"),
  PL: () => import("@/app/lib/i18n/locales/pl"),
  UK: () => import("@/app/lib/i18n/locales/uk"),
  HE: () => import("@/app/lib/i18n/locales/he"),
  UZ: () => import("@/app/lib/i18n/locales/uz"),
  MY: () => import("@/app/lib/i18n/locales/my"),
  AZ: () => import("@/app/lib/i18n/locales/az"),
  SI: () => import("@/app/lib/i18n/locales/si"),
  KK: () => import("@/app/lib/i18n/locales/kk"),
  LO: () => import("@/app/lib/i18n/locales/lo"),
  KY: () => import("@/app/lib/i18n/locales/ky"),
}

const loaded: Partial<Record<LanguageCode, TranslationDictionary>> = {}
/** React's own fields on a promise it can read without waiting (`use`). */
type SettledPromise = Promise<void> & { status?: "pending" | "fulfilled"; value?: undefined }
const downloads: Partial<Record<LanguageCode, SettledPromise>> = {}
const failed = new Set<LanguageCode>()
let version = 0
const listeners = new Set<() => void>()

/**
 * Start, or join, the download of a language's dictionary. The promise resolves once the language has settled: its
 * dictionary is in memory, or the download failed and the language stays on its English fallback. It never rejects,
 * so a render that waits on it cannot throw.
 */
export function loadLocale(language: LanguageCode): Promise<void> {
  const existing = downloads[language]
  if (existing) return existing
  const loader = language === "EN" ? undefined : LOADERS[language]
  const settle = (promise: SettledPromise) => {
    promise.status = "fulfilled"
    promise.value = undefined
  }
  const promise: SettledPromise = loader
    ? loader().then(
        (mod) => {
          loaded[language] = mod.default
          version += 1
          settle(promise)
          listeners.forEach((notify) => notify())
        },
        () => {
          // Keep the English fallback; the next mounted useTranslation tries again.
          failed.add(language)
          settle(promise)
        },
      )
    : Promise.resolve()
  if (!loader) settle(promise)
  downloads[language] = promise
  return promise
}

export function ensureLocaleLoaded(language: LanguageCode) {
  if (language === "EN" || loaded[language]) return
  if (failed.delete(language)) delete downloads[language]
  void loadLocale(language)
}

// The browser knows the page's language before React starts (the cookie the server read, else the stored choice):
// begin its download now instead of after hydration.
if (typeof window !== "undefined") {
  try {
    const early = readLanguageCookie() ?? languageFromCookie(window.localStorage.getItem(LANGUAGE_COOKIE))
    if (early !== "EN") void loadLocale(early)
  } catch {
    // Storage can be blocked; the language then loads when the provider names it.
  }
}

export function subscribeLocales(notify: () => void) {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}

/** Bumps each time a dictionary lands: the reading useTranslation re-renders on. */
export const loadedLocalesVersion = () => version

/** A language's dictionary once loaded; undefined for English and before the chunk lands. */
export function loadedDictionary(language: LanguageCode): TranslationDictionary | undefined {
  return loaded[language]
}
