"use client"

import { DirectionProvider } from "@radix-ui/react-direction"
import type { ReactNode } from "react"
import * as ReactRuntime from "react"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { LANGUAGE_HTML_LANG, isRtlLanguage } from "@/app/lib/i18n/language-html-lang"
import { writeLanguageCookie } from "@/app/lib/i18n/language-cookie"
import { loadLocale } from "@/app/lib/i18n/locale-loader"
import {
  getCompactNumbers,
  registerServerLocaleReader,
  setActiveCurrency,
  setActiveLocale,
  setCompactNumbers,
} from "@/app/lib/currency/active-rate"
import { getAppSettings, subscribeAppSettings } from "@/app/lib/settings/app-settings"
import { applyCachedLiveRates, fetchLiveRates } from "@/app/lib/currency/exchange-rates"
import { FX_RATES_UPDATED_EVENT } from "@/app/lib/currency/rates"

const STORAGE_KEY = "avana-show-dollar-amounts"
const LANGUAGE_STORAGE_KEY = "avana-language"
const CURRENCY_STORAGE_KEY = "avana-currency"

export const LANGUAGE_OPTIONS = [
  { code: "EN", label: "English" },
  { code: "ZH", label: "Chinese" },
  { code: "ES", label: "Spanish" },
  { code: "AR", label: "Arabic" },
  { code: "DE", label: "German" },
  { code: "HI", label: "Hindi" },
  { code: "TR", label: "Turkish" },
  { code: "NL", label: "Dutch" },
  { code: "FR", label: "French" },
  { code: "ID", label: "Indonesian" },
  { code: "JA", label: "Japanese" },
  { code: "KO", label: "Korean" },
  { code: "PT", label: "Portuguese" },
  { code: "RU", label: "Russian" },
] as const

export const CURRENCY_OPTIONS = [
  { code: "USD", label: "USD", flag: "🇺🇸" },
  { code: "ARS", label: "ARS", flag: "🇦🇷" },
  { code: "AUD", label: "AUD", flag: "🇦🇺" },
  { code: "BRL", label: "BRL", flag: "🇧🇷" },
  { code: "CAD", label: "CAD", flag: "🇨🇦" },
  { code: "CNY", label: "CNY", flag: "🇨🇳" },
  { code: "COP", label: "COP", flag: "🇨🇴" },
  { code: "EUR", label: "EUR", flag: "🇪🇺" },
  { code: "GBP", label: "GBP", flag: "🇬🇧" },
  { code: "HKD", label: "HKD", flag: "🇭🇰" },
  { code: "IDR", label: "IDR", flag: "🇮🇩" },
  { code: "INR", label: "INR", flag: "🇮🇳" },
  { code: "JPY", label: "JPY", flag: "🇯🇵" },
  { code: "KRW", label: "KRW", flag: "🇰🇷" },
] as const

export type LanguageCode = (typeof LANGUAGE_OPTIONS)[number]["code"]
export type CurrencyCode = (typeof CURRENCY_OPTIONS)[number]["code"]

type DisplayPreferencesContextValue = {
  showDollarAmounts: boolean
  setShowDollarAmounts: (value: boolean) => void
  toggleShowDollarAmounts: () => void
  language: LanguageCode
  setLanguage: (value: LanguageCode) => void
  currency: CurrencyCode
  setCurrency: (value: CurrencyCode) => void
  /** Bumps whenever live FX rates are (re)applied or the compact-numbers setting changes, so consumers re-format. */
  ratesVersion: number
}

type AmountDisplayPreferences = Pick<
  DisplayPreferencesContextValue,
  "showDollarAmounts" | "setShowDollarAmounts" | "toggleShowDollarAmounts"
>
type LocaleDisplayPreferences = Omit<DisplayPreferencesContextValue, keyof AmountDisplayPreferences>

/**
 * React's `use`, which waits for a promise during render. The app runs on the React that Next ships, which has it; the
 * installed React 18 (its types, and the unit tests) does not, so it is read off the module and may be absent.
 */
const reactUse = (ReactRuntime as unknown as { use?: <T>(promise: Promise<T>) => T }).use

/**
 * The page's locale for the server's number and date formatters (currency/active-rate.ts `getActiveLocale`). React
 * sets a context's current value as it renders each page, and restores it when it moves to another page's work, so the
 * formatters read the language of the page being rendered even with several visitors' pages in flight. The server
 * renderer keeps it in `_currentValue2` (it runs as React's secondary renderer); `_currentValue` covers a server
 * renderer that runs as the primary one. Off the server nothing reads it.
 */
const ServerLocaleContext = createContext<string | null>(null)
registerServerLocaleReader(() => {
  const context = ServerLocaleContext as unknown as { _currentValue?: string | null; _currentValue2?: string | null }
  return context._currentValue2 ?? context._currentValue
})

const AmountDisplayPreferencesContext = createContext<AmountDisplayPreferences | null>(null)
const LocaleDisplayPreferencesContext = createContext<LocaleDisplayPreferences | null>(null)

/**
 * `initialLanguage` is the language the server read from the language cookie (lib/i18n/language-cookie.ts). With it
 * the first HTML is already in that language, words and digits, and the browser hydrates the same page; without it
 * the page starts in English and switches once the stored choice is read.
 */
export function DisplayPreferencesProvider({
  children,
  initialLanguage = "EN",
}: {
  children: ReactNode
  initialLanguage?: LanguageCode
}) {
  const [showDollarAmounts, setShowDollarAmountsState] = useState(true)
  // Point the shared number formatters at the page's language before any child formats a figure, on the server and
  // in the browser alike, so the two renders agree.
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    setActiveLocale(initialLanguage)
    return initialLanguage
  })
  // The server renders many viewers from one process: name this page's language again on every server render.
  if (typeof window === "undefined") setActiveLocale(language)
  // The server-rendered language's words must be in memory before its page renders or hydrates: wait for them here
  // (the server's import, or the download locale-loader started as it loaded) instead of hydrating in English.
  // `use` runs on every render, with the one promise this page started with: calling it only while the download was
  // pending changed the order of hooks once it landed. A settled promise is read without waiting.
  const [localeReady] = useState(() => loadLocale(initialLanguage))
  if (typeof reactUse === "function") reactUse(localeReady)
  const [currency, setCurrencyState] = useState<CurrencyCode>("USD")
  const needsLiveFx = currency !== "USD"
  const [ratesVersion, setRatesVersion] = useState(0)
  // State, not a ref: the persist effects run in the same commit as the restore effect, so a
  // ref set there let them write the defaults over the stored preferences.
  const [hydrated, setHydrated] = useState(false)
  // Mirrors the current currency for the async live-rate callback, which resolves
  // after the user may have switched again.
  const currencyRef = useRef<CurrencyCode>("USD")

  useEffect(() => {
    const storedValue = window.localStorage.getItem(STORAGE_KEY)
    const storedLanguage = window.localStorage.getItem(LANGUAGE_STORAGE_KEY)
    const storedCurrency = window.localStorage.getItem(CURRENCY_STORAGE_KEY) as CurrencyCode | null

    if (storedValue === "false") {
      setShowDollarAmountsState(false)
    }
    if (storedValue === "true") {
      setShowDollarAmountsState(true)
    }
    const migratedLanguage = storedLanguage?.startsWith("ES-")
      ? "ES"
      : storedLanguage?.startsWith("ZH-")
        ? "ZH"
        : storedLanguage
    if (migratedLanguage && LANGUAGE_OPTIONS.some((option) => option.code === migratedLanguage)) {
      // The formatters first, as for the currency below: the re-render this state change starts must already format
      // in the stored language, or figures built in it keep English digits beside the ones built later.
      setActiveLocale(migratedLanguage as LanguageCode)
      setLanguageState(migratedLanguage as LanguageCode)
    }
    // Apply any cached live rates before pinning the active rate, so a repeat
    // visitor renders at the last-known live rate with no baseline flash.
    applyCachedLiveRates()
    if (storedCurrency && CURRENCY_OPTIONS.some((option) => option.code === storedCurrency)) {
      // Update the module-level rate first so the shared USD formatters convert on the
      // very next render (no one-frame lag in the wrong currency).
      setActiveCurrency(storedCurrency)
      setCurrencyState(storedCurrency)
      currencyRef.current = storedCurrency
    }

    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!needsLiveFx) return
    // USD is the base unit and needs no exchange-rate request.
    let cancelled = false
    fetchLiveRates().then((updated) => {
      if (cancelled || !updated) return
      setActiveCurrency(currencyRef.current)
      setRatesVersion((version) => version + 1)
    })
    return () => {
      cancelled = true
    }
  }, [needsLiveFx])

  // Re-render currency consumers when live FX rates are applied from ANY source — the client poll
  // above or the validated Convex FX subscription (which dispatches FX_RATES_UPDATED_EVENT).
  useEffect(() => {
    const onFxUpdated = () => {
      setActiveCurrency(currencyRef.current)
      setRatesVersion((version) => version + 1)
    }
    window.addEventListener(FX_RATES_UPDATED_EVENT, onFxUpdated)
    return () => window.removeEventListener(FX_RATES_UPDATED_EVENT, onFxUpdated)
  }, [])

  // Settings → Compact numbers: point the shared formatters at it and re-render their consumers.
  useEffect(() => {
    const applyCompact = () => {
      const next = getAppSettings().compactNumbers
      if (next === getCompactNumbers()) return
      setCompactNumbers(next)
      setRatesVersion((version) => version + 1)
    }
    applyCompact()
    return subscribeAppSettings(applyCompact)
  }, [])

  useEffect(() => {
    if (!hydrated) {
      return
    }

    window.localStorage.setItem(STORAGE_KEY, showDollarAmounts ? "true" : "false")
  }, [hydrated, showDollarAmounts])

  useEffect(() => {
    if (!hydrated) {
      return
    }

    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language)
    // The server's copy, so the next page is rendered in this language from its first HTML.
    writeLanguageCookie(language)
  }, [hydrated, language])

  // Keep the document language attribute in sync so the browser (and assistive
  // tech) treat the page as the selected locale. Mirror the RTL flag onto `dir`
  // so Arabic renders right-to-left — Tailwind's `logical` utilities we've
  // migrated to (ms-/me-/ps-/pe-/text-start/end) flip automatically once `dir`
  // is set. LTR locales keep `dir="ltr"` explicitly so a stale RTL bit from a
  // language swap doesn't linger.
  useEffect(() => {
    document.documentElement.lang = LANGUAGE_HTML_LANG[language] ?? "en"
    document.documentElement.dir = isRtlLanguage(language) ? "rtl" : "ltr"
    // The shared number formatters are not set here: every change of language sets them before the render that shows
    // it. Setting them from this effect put them back to the previous language (this effect's own, read when it was
    // created) right after the stored choice was applied, so the page it then rendered kept English digits.
  }, [language])

  useEffect(() => {
    if (!hydrated) {
      return
    }

    window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency)
  }, [currency, hydrated])

  // Sibling tabs write the same preference keys; `storage` only fires in other
  // documents, so this mirrors language/currency/amount visibility without loops.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key == null || event.newValue == null) return

      if (event.key === STORAGE_KEY) {
        if (event.newValue !== "true" && event.newValue !== "false") return
        const next = event.newValue === "true"
        setShowDollarAmountsState((current) => (current === next ? current : next))
        return
      }

      if (event.key === LANGUAGE_STORAGE_KEY) {
        const migratedLanguage = event.newValue.startsWith("ES-")
          ? "ES"
          : event.newValue.startsWith("ZH-")
            ? "ZH"
            : event.newValue
        if (!LANGUAGE_OPTIONS.some((option) => option.code === migratedLanguage)) return
        const next = migratedLanguage as LanguageCode
        setActiveLocale(next)
        setLanguageState((current) => (current === next ? current : next))
        return
      }

      if (event.key === CURRENCY_STORAGE_KEY) {
        if (!CURRENCY_OPTIONS.some((option) => option.code === event.newValue)) return
        const next = event.newValue as CurrencyCode
        setActiveCurrency(next)
        currencyRef.current = next
        setCurrencyState((current) => (current === next ? current : next))
      }
    }

    window.addEventListener("storage", handleStorage)
    return () => window.removeEventListener("storage", handleStorage)
  }, [])

  const setShowDollarAmounts = useCallback((value: boolean) => {
    setShowDollarAmountsState(value)
  }, [])

  const toggleShowDollarAmounts = useCallback(() => {
    setShowDollarAmountsState((currentValue) => !currentValue)
  }, [])

  const setLanguage = useCallback((value: LanguageCode) => {
    // Sync the shared formatters' locale before the state-driven re-render, as setCurrency does for the rate.
    setActiveLocale(value)
    setLanguageState(value)
  }, [])

  const setCurrency = useCallback((value: CurrencyCode) => {
    // Sync the shared formatters' rate before the state-driven re-render.
    setActiveCurrency(value)
    setCurrencyState(value)
    currencyRef.current = value
  }, [])

  const amountValue = useMemo<AmountDisplayPreferences>(
    () => ({
      showDollarAmounts,
      setShowDollarAmounts,
      toggleShowDollarAmounts,
    }),
    [setShowDollarAmounts, showDollarAmounts, toggleShowDollarAmounts],
  )
  const localeValue = useMemo<LocaleDisplayPreferences>(
    () => ({
      language,
      setLanguage,
      currency,
      setCurrency,
      ratesVersion,
    }),
    [currency, language, ratesVersion, setCurrency, setLanguage],
  )

  return (
    <ServerLocaleContext.Provider value={LANGUAGE_HTML_LANG[language] ?? "en-US"}>
      <AmountDisplayPreferencesContext.Provider value={amountValue}>
        <LocaleDisplayPreferencesContext.Provider value={localeValue}>
          {/* Popovers, sheets and menus open from the side their trigger is on in Arabic. */}
          <DirectionProvider dir={isRtlLanguage(language) ? "rtl" : "ltr"}>{children}</DirectionProvider>
        </LocaleDisplayPreferencesContext.Provider>
      </AmountDisplayPreferencesContext.Provider>
    </ServerLocaleContext.Provider>
  )
}

export function useDisplayPreferences() {
  const amount = useContext(AmountDisplayPreferencesContext)
  const locale = useContext(LocaleDisplayPreferencesContext)
  if (!amount || !locale) {
    throw new Error("useDisplayPreferences must be used within a DisplayPreferencesProvider")
  }

  return { ...amount, ...locale }
}

export function useOptionalDisplayPreferences() {
  const amount = useContext(AmountDisplayPreferencesContext)
  const locale = useContext(LocaleDisplayPreferencesContext)
  return amount && locale ? { ...amount, ...locale } : null
}

export function useAmountDisplayPreferences() {
  const context = useContext(AmountDisplayPreferencesContext)
  if (!context) throw new Error("useAmountDisplayPreferences must be used within a DisplayPreferencesProvider")
  return context
}

/** Whether Hide balances is off, for shared cells that may render outside the provider (tests, isolated trees): true there. */
export function useShowDollarAmounts(): boolean {
  return useContext(AmountDisplayPreferencesContext)?.showDollarAmounts ?? true
}

export function useLocaleDisplayPreferences() {
  const context = useContext(LocaleDisplayPreferencesContext)
  if (!context) throw new Error("useLocaleDisplayPreferences must be used within a DisplayPreferencesProvider")
  return context
}

export function useOptionalLocaleDisplayPreferences() {
  return useContext(LocaleDisplayPreferencesContext)
}
