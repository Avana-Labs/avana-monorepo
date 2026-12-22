"use client"

import { useCallback, useEffect, useSyncExternalStore } from "react"
import { useOptionalLocaleDisplayPreferences } from "@/app/components/display-preferences"
import { setActiveLocale } from "@/app/lib/currency/active-rate"
import {
  ensureLocaleLoaded,
  loadedDictionary,
  loadedLocalesVersion,
  subscribeLocales,
} from "@/app/lib/i18n/locale-loader"
import { translateWith } from "@/app/lib/i18n/translate-core"

/**
 * Returns a `t(englishString)` translator bound to the user's selected language (from the header
 * switcher). English renders synchronously with no locale download; other languages fall back to
 * English until their dictionary chunk loads, then re-render translated.
 */
export function useTranslation() {
  const preferences = useOptionalLocaleDisplayPreferences()
  const language = preferences?.language ?? "EN"
  // The server renders many viewers from one process: name this page's language again for the shared number
  // formatters, so a figure in this component is never in the digits of a request rendered in between.
  if (typeof window === "undefined") setActiveLocale(language)
  // Re-render when the active locale's chunk lands (module-level version bump). The same reading for the server
  // snapshot: a dictionary loaded before hydration is not a change, so hydration does not render twice.
  const loadedVersion = useSyncExternalStore(subscribeLocales, loadedLocalesVersion, loadedLocalesVersion)
  useEffect(() => {
    ensureLocaleLoaded(language)
  }, [language])
  const t = useCallback(
    (key: string) => (language === "EN" ? key : translateWith(loadedDictionary(language), key)),
    [language, loadedVersion],
  )
  return { t, language }
}
