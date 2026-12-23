import type { CurrencyCode, LanguageCode } from "@/app/components/display-preferences"
import { currencySymbolFor, exchangeRateFor, ZERO_DECIMAL_CURRENCIES } from "@/app/lib/currency/rates"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"

/**
 * Module-level "active currency" that the shared USD formatters read so a single
 * switch in the header re-denominates amounts across the app without threading a
 * currency arg through hundreds of call sites.
 *
 * SSR safety: this is NEVER mutated on the server (only the client provider calls
 * setActiveCurrency, in an effect/handler), so server renders always emit USD and
 * the first client render matches before converting post-hydration.
 */
type ActiveCurrency = { currency: CurrencyCode; rate: number; symbol: string; zeroDecimal: boolean }

let active: ActiveCurrency = { currency: "USD", rate: 1, symbol: "$", zeroDecimal: false }

export function setActiveCurrency(currency: CurrencyCode): void {
  active = {
    currency,
    rate: exchangeRateFor(currency),
    symbol: currencySymbolFor(currency),
    zeroDecimal: ZERO_DECIMAL_CURRENCIES.has(currency),
  }
}

export function getActiveCurrency(): ActiveCurrency {
  return active
}

/**
 * Module-level "active locale" (BCP-47) that the shared number formatters read so digit grouping
 * and decimal separators follow the viewer's selected language — a German viewer sees 1.234,56,
 * an Indian viewer sees lakh grouping — WITHOUT changing the app's deliberate custom currency
 * symbols. Defaults to "en-US". DisplayPreferencesProvider sets it before its first render from the
 * language the server read in the language cookie, on the server and in the browser, so the server's
 * HTML and the hydrated page show the same digits; with no cookie both stay in en-US until the stored
 * choice is read. On the server the value is shared by every request the process is rendering, so the
 * provider and the useTranslation / useCurrency hooks name their request's language again on each render.
 * Server Components (page data built before the client tree) never set it: their labels are en-US, and
 * the page's client entry re-formats them (localizeFigureLabel in currency/format.ts).
 */
let activeLocale = "en-US"

export function setActiveLocale(language: LanguageCode): void {
  activeLocale = LANGUAGE_HTML_LANG[language] ?? "en-US"
}

/**
 * The server renders many visitors' pages at once from one process, and React interleaves them, so a module value
 * cannot hold one page's language there: on the server the locale is read from the page's own React context, which
 * React keeps per page while it renders (DisplayPreferencesProvider registers the reader), en-US outside a provider.
 * Where no provider module is loaded (Server Components, which never set the module value, and plain unit tests) and
 * in the browser, where there is one page, it is the module value.
 */
let serverLocaleReader: (() => string | null | undefined) | null = null

export function registerServerLocaleReader(read: () => string | null | undefined): void {
  serverLocaleReader = read
}

export function getActiveLocale(): string {
  if (typeof window === "undefined" && serverLocaleReader) return serverLocaleReader() || "en-US"
  return activeLocale
}

/** Convert a USD amount to the active currency (identity when USD). */
export function toActive(usdValue: number): number {
  return usdValue * active.rate
}

/**
 * Compose an already-formatted numeric body with the active currency symbol,
 * placing the minus sign OUTSIDE the symbol ("-$500", never "$-500") and never
 * emitting a negative sign for a value that rounds to zero ("$0.00", never
 * "$-0.00"). Shared by every USD formatter so negative handling is uniform.
 */
export function withCurrencySymbol(value: number, formattedAbs: string): string {
  // Any non-zero digit, in any locale's separators ("0,00" in German is zero; Number() would read NaN).
  const negative = value < 0 && /[1-9]/.test(formattedAbs)
  const text = `${negative ? "-" : ""}${active.symbol}${formattedAbs}`
  // Arabic: "-$5" held left to right, never "$5-" (locale-digits bidiFigure; inlined, as that module reads this one).
  return negative && getActiveLocale().startsWith("ar") ? `\u2066${text}\u2069` : text
}

/**
 * Module-level "compact numbers" setting (Settings → Account): on, summaries read 1.2M; off, the
 * compact formatters show the exact grouped value. Same SSR contract as the active currency: only
 * the client provider changes it, so server renders and the first client render stay compact.
 */
let compactNumbers = true

export function setCompactNumbers(value: boolean): void {
  compactNumbers = value
}

export function getCompactNumbers(): boolean {
  return compactNumbers
}
