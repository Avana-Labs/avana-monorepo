"use client"

import { DirectionProvider } from "@radix-ui/react-direction"
import { useRouter } from "next/navigation"
import type { ReactNode } from "react"
import * as ReactRuntime from "react"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { LANGUAGE_HTML_LANG, intlLocaleFor, isRtlLanguage } from "@/app/lib/i18n/language-html-lang"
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

/** The website's languages, in its order (by number of speakers), then seven more in the same order. */
export const LANGUAGE_OPTIONS = [
  { code: "EN", label: "English" },
  { code: "ZH", label: "Simplified Chinese" },
  { code: "ZH_TW", label: "Traditional Chinese" },
  { code: "HI", label: "Hindi" },
  { code: "ES", label: "Spanish" },
  { code: "AR", label: "Arabic" },
  { code: "FR", label: "French" },
  { code: "BN", label: "Bengali" },
  { code: "PT", label: "Portuguese" },
  { code: "RU", label: "Russian" },
  { code: "UR", label: "Urdu" },
  { code: "ID", label: "Indonesian" },
  { code: "DE", label: "German" },
  { code: "JA", label: "Japanese" },
  { code: "FA", label: "Persian" },
  { code: "SW", label: "Swahili" },
  { code: "VI", label: "Vietnamese" },
  { code: "TR", label: "Turkish" },
  { code: "KO", label: "Korean" },
  { code: "HA", label: "Hausa" },
  { code: "IT", label: "Italian" },
  { code: "TH", label: "Thai" },
  { code: "PL", label: "Polish" },
  { code: "UK", label: "Ukrainian" },
  { code: "NL", label: "Dutch" },
  { code: "HE", label: "Hebrew" },
  { code: "UZ", label: "Uzbek" },
  { code: "MY", label: "Burmese" },
  { code: "AZ", label: "Azerbaijani" },
  { code: "SI", label: "Sinhala" },
  { code: "KK", label: "Kazakh" },
  { code: "LO", label: "Lao" },
  { code: "KY", label: "Kyrgyz" },
] as const

export const CURRENCY_OPTIONS = [
  { code: "USD", label: "USD", flag: "🇺🇸" },
  { code: "AED", label: "AED", flag: "🇦🇪" },
  { code: "AFN", label: "AFN", flag: "🇦🇫" },
  { code: "ALL", label: "ALL", flag: "🇦🇱" },
  { code: "AOA", label: "AOA", flag: "🇦🇴" },
  { code: "ARS", label: "ARS", flag: "🇦🇷" },
  { code: "AUD", label: "AUD", flag: "🇦🇺" },
  { code: "AZN", label: "AZN", flag: "🇦🇿" },
  { code: "BAM", label: "BAM", flag: "🇧🇦" },
  { code: "BDT", label: "BDT", flag: "🇧🇩" },
  { code: "BHD", label: "BHD", flag: "🇧🇭" },
  { code: "BIF", label: "BIF", flag: "🇧🇮" },
  { code: "BND", label: "BND", flag: "🇧🇳" },
  { code: "BOB", label: "BOB", flag: "🇧🇴" },
  { code: "BRL", label: "BRL", flag: "🇧🇷" },
  { code: "BSD", label: "BSD", flag: "🇧🇸" },
  { code: "BWP", label: "BWP", flag: "🇧🇼" },
  { code: "BZD", label: "BZD", flag: "🇧🇿" },
  { code: "CAD", label: "CAD", flag: "🇨🇦" },
  { code: "CDF", label: "CDF", flag: "🇨🇩" },
  { code: "CHF", label: "CHF", flag: "🇨🇭" },
  { code: "CLP", label: "CLP", flag: "🇨🇱" },
  { code: "CNY", label: "CNY", flag: "🇨🇳" },
  { code: "COP", label: "COP", flag: "🇨🇴" },
  { code: "CRC", label: "CRC", flag: "🇨🇷" },
  { code: "CVE", label: "CVE", flag: "🇨🇻" },
  { code: "DJF", label: "DJF", flag: "🇩🇯" },
  { code: "DOP", label: "DOP", flag: "🇩🇴" },
  { code: "DZD", label: "DZD", flag: "🇩🇿" },
  { code: "EGP", label: "EGP", flag: "🇪🇬" },
  { code: "ERN", label: "ERN", flag: "🇪🇷" },
  { code: "EUR", label: "EUR", flag: "🇪🇺" },
  { code: "GBP", label: "GBP", flag: "🇬🇧" },
  { code: "GHS", label: "GHS", flag: "🇬🇭" },
  { code: "GMD", label: "GMD", flag: "🇬🇲" },
  { code: "GNF", label: "GNF", flag: "🇬🇳" },
  { code: "GTQ", label: "GTQ", flag: "🇬🇹" },
  { code: "HKD", label: "HKD", flag: "🇭🇰" },
  { code: "HNL", label: "HNL", flag: "🇭🇳" },
  { code: "HTG", label: "HTG", flag: "🇭🇹" },
  { code: "IDR", label: "IDR", flag: "🇮🇩" },
  { code: "ILS", label: "ILS", flag: "🇮🇱" },
  { code: "INR", label: "INR", flag: "🇮🇳" },
  { code: "JMD", label: "JMD", flag: "🇯🇲" },
  { code: "JOD", label: "JOD", flag: "🇯🇴" },
  { code: "JPY", label: "JPY", flag: "🇯🇵" },
  { code: "KES", label: "KES", flag: "🇰🇪" },
  { code: "KGS", label: "KGS", flag: "🇰🇬" },
  { code: "KHR", label: "KHR", flag: "🇰🇭" },
  { code: "KMF", label: "KMF", flag: "🇰🇲" },
  { code: "KRW", label: "KRW", flag: "🇰🇷" },
  { code: "KWD", label: "KWD", flag: "🇰🇼" },
  { code: "KYD", label: "KYD", flag: "🇰🇾" },
  { code: "KZT", label: "KZT", flag: "🇰🇿" },
  { code: "LAK", label: "LAK", flag: "🇱🇦" },
  { code: "LKR", label: "LKR", flag: "🇱🇰" },
  { code: "LRD", label: "LRD", flag: "🇱🇷" },
  { code: "LYD", label: "LYD", flag: "🇱🇾" },
  { code: "MAD", label: "MAD", flag: "🇲🇦" },
  { code: "MDL", label: "MDL", flag: "🇲🇩" },
  { code: "MGA", label: "MGA", flag: "🇲🇬" },
  { code: "MKD", label: "MKD", flag: "🇲🇰" },
  { code: "MMK", label: "MMK", flag: "🇲🇲" },
  { code: "MNT", label: "MNT", flag: "🇲🇳" },
  { code: "MRU", label: "MRU", flag: "🇲🇷" },
  { code: "MWK", label: "MWK", flag: "🇲🇼" },
  { code: "MXN", label: "MXN", flag: "🇲🇽" },
  { code: "MZN", label: "MZN", flag: "🇲🇿" },
  { code: "NAD", label: "NAD", flag: "🇳🇦" },
  { code: "NGN", label: "NGN", flag: "🇳🇬" },
  { code: "NIO", label: "NIO", flag: "🇳🇮" },
  { code: "NPR", label: "NPR", flag: "🇳🇵" },
  { code: "NZD", label: "NZD", flag: "🇳🇿" },
  { code: "OMR", label: "OMR", flag: "🇴🇲" },
  { code: "PAB", label: "PAB", flag: "🇵🇦" },
  { code: "PEN", label: "PEN", flag: "🇵🇪" },
  { code: "PGK", label: "PGK", flag: "🇵🇬" },
  { code: "PHP", label: "PHP", flag: "🇵🇭" },
  { code: "PKR", label: "PKR", flag: "🇵🇰" },
  { code: "PLN", label: "PLN", flag: "🇵🇱" },
  { code: "PYG", label: "PYG", flag: "🇵🇾" },
  { code: "QAR", label: "QAR", flag: "🇶🇦" },
  { code: "RSD", label: "RSD", flag: "🇷🇸" },
  { code: "RUB", label: "RUB", flag: "🇷🇺" },
  { code: "RWF", label: "RWF", flag: "🇷🇼" },
  { code: "SAR", label: "SAR", flag: "🇸🇦" },
  { code: "SGD", label: "SGD", flag: "🇸🇬" },
  { code: "SOS", label: "SOS", flag: "🇸🇴" },
  { code: "THB", label: "THB", flag: "🇹🇭" },
  { code: "TJS", label: "TJS", flag: "🇹🇯" },
  { code: "TMT", label: "TMT", flag: "🇹🇲" },
  { code: "TND", label: "TND", flag: "🇹🇳" },
  { code: "TRY", label: "TRY", flag: "🇹🇷" },
  { code: "TTD", label: "TTD", flag: "🇹🇹" },
  { code: "TWD", label: "TWD", flag: "🇹🇼" },
  { code: "TZS", label: "TZS", flag: "🇹🇿" },
  { code: "UAH", label: "UAH", flag: "🇺🇦" },
  { code: "UGX", label: "UGX", flag: "🇺🇬" },
  { code: "UZS", label: "UZS", flag: "🇺🇿" },
  { code: "VND", label: "VND", flag: "🇻🇳" },
  { code: "XAF", label: "XAF", flag: "🇨🇲" },
  { code: "XOF", label: "XOF", flag: "🇸🇳" },
  { code: "YER", label: "YER", flag: "🇾🇪" },
  { code: "ZAR", label: "ZAR", flag: "🇿🇦" },
  { code: "ZMW", label: "ZMW", flag: "🇿🇲" },
] as const

export type LanguageCode = (typeof LANGUAGE_OPTIONS)[number]["code"]

/** An older stored value as today's code: "ES-MX" is Spanish, "ZH-TW" and "ZH-HK" Traditional Chinese, any other "ZH-…" Simplified. */
function migrateLanguage<T extends string | null | undefined>(stored: T): T | "ES" | "ZH" | "ZH_TW" {
  if (stored?.startsWith("ES-")) return "ES"
  if (stored === "ZH-TW" || stored === "ZH-HK") return "ZH_TW"
  if (stored?.startsWith("ZH-")) return "ZH"
  return stored
}
export type CurrencyCode = (typeof CURRENCY_OPTIONS)[number]["code"]

type DisplayPreferencesContextValue = {
  showDollarAmounts: boolean
  setShowDollarAmounts: (value: boolean) => void
  toggleShowDollarAmounts: () => void
  language: LanguageCode
  setLanguage: (value: LanguageCode) => void
  currency: CurrencyCode
  setCurrency: (value: CurrencyCode) => void
  ratesVersion: number
}

type AmountDisplayPreferences = Pick<
  DisplayPreferencesContextValue,
  "showDollarAmounts" | "setShowDollarAmounts" | "toggleShowDollarAmounts"
>
type LocaleDisplayPreferences = Omit<DisplayPreferencesContextValue, keyof AmountDisplayPreferences>

/** The app runs on the React that Next ships, which has it; the installed React 18 (its types, and the unit tests) does not, so it is read off the module and may be absent. */
const reactUse = (ReactRuntime as unknown as { use?: <T>(promise: Promise<T>) => T }).use

const ServerLocaleContext = createContext<string | null>(null)
registerServerLocaleReader(() => {
  const context = ServerLocaleContext as unknown as { _currentValue?: string | null; _currentValue2?: string | null }
  return context._currentValue2 ?? context._currentValue
})

const AmountDisplayPreferencesContext = createContext<AmountDisplayPreferences | null>(null)
const LocaleDisplayPreferencesContext = createContext<LocaleDisplayPreferences | null>(null)

/** `initialLanguage` is the language the server read from the language cookie (lib/i18n/language-cookie.ts). */
/** Longest a stored Compact numbers choice waits for the page to hydrate (ms); past it the page is taken as done. */
const HYDRATION_WAIT_MS = 10_000
const NOT_RENDERED_BY_REACT = new Set(["SCRIPT", "LINK", "STYLE", "TEMPLATE", "NOSCRIPT"])

/** Whether every element of the page's main content is React's yet: one that hydrates later has no fiber until it does. */
function pageHydrated(): boolean {
  for (const element of document.querySelectorAll("main *")) {
    if (NOT_RENDERED_BY_REACT.has(element.tagName)) continue
    if (!Object.keys(element).some((key) => key.startsWith("__reactFiber$"))) return false
  }
  return true
}

export function DisplayPreferencesProvider({
  children,
  initialLanguage = "EN",
}: {
  children: ReactNode
  initialLanguage?: LanguageCode
}) {
  const [showDollarAmounts, setShowDollarAmountsState] = useState(true)
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    setActiveLocale(initialLanguage)
    return initialLanguage
  })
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
  const [hydrated, setHydrated] = useState(false)
  const router = useRouter()
  const writtenLanguage = useRef<string | null>(null)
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
    const migratedLanguage = migrateLanguage(storedLanguage)
    if (migratedLanguage && LANGUAGE_OPTIONS.some((option) => option.code === migratedLanguage)) {
      // The formatters first, as for the currency below: the re-render this state change starts must already format in the stored language, or figures built in it keep English digits beside the ones built later.
      setActiveLocale(migratedLanguage as LanguageCode)
      setLanguageState(migratedLanguage as LanguageCode)
    }
    // Apply any cached live rates before pinning the active rate, so a repeat visitor renders at the last-known live rate with no baseline flash.
    applyCachedLiveRates()
    if (storedCurrency && CURRENCY_OPTIONS.some((option) => option.code === storedCurrency)) {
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

  useEffect(() => {
    const onFxUpdated = () => {
      setActiveCurrency(currencyRef.current)
      setRatesVersion((version) => version + 1)
    }
    window.addEventListener(FX_RATES_UPDATED_EVENT, onFxUpdated)
    return () => window.removeEventListener(FX_RATES_UPDATED_EVENT, onFxUpdated)
  }, [])

  useEffect(() => {
    const applyCompact = () => {
      const next = getAppSettings().compactNumbers
      if (next === getCompactNumbers()) return
      setCompactNumbers(next)
      setRatesVersion((version) => version + 1)
    }
    // The stored choice waits until the page has hydrated: a page's figures stream in and hydrate after this effect,
    // and the formatters they call read this module value, so switching it earlier made them render full figures
    // against the server's compact ones (a hydration error with Compact numbers off).
    const timerId = { current: undefined as ReturnType<typeof setTimeout> | undefined }
    const startedAt = Date.now()
    const settle = () => {
      if (pageHydrated() || Date.now() - startedAt > HYDRATION_WAIT_MS) applyCompact()
      else timerId.current = setTimeout(settle, 50)
    }
    settle()
    const unsubscribe = subscribeAppSettings(applyCompact)
    return () => {
      clearTimeout(timerId.current)
      unsubscribe()
    }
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
    writeLanguageCookie(language)
    // Server-rendered titles and cached pages were made in the old language.
    if (writtenLanguage.current !== null && writtenLanguage.current !== language) router.refresh()
    writtenLanguage.current = language
  }, [hydrated, language, router])

  // Keep the document language attribute in sync so the browser (and assistive tech) treat the page as the selected locale. LTR locales keep `dir="ltr"` explicitly so a stale RTL bit from a language swap doesn't linger.
  useEffect(() => {
    document.documentElement.lang = LANGUAGE_HTML_LANG[language] ?? "en"
    document.documentElement.dir = isRtlLanguage(language) ? "rtl" : "ltr"
  }, [language])

  useEffect(() => {
    if (!hydrated) {
      return
    }

    window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency)
  }, [currency, hydrated])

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
        const migratedLanguage = migrateLanguage(event.newValue)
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
    setActiveLocale(value)
    setLanguageState(value)
  }, [])

  const setCurrency = useCallback((value: CurrencyCode) => {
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
    <ServerLocaleContext.Provider value={intlLocaleFor(language)}>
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
