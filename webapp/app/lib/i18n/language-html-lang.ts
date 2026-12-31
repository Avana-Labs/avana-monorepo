import type { LanguageCode } from "@/app/components/display-preferences"

/**
 * Language code → BCP-47 tag for the document `lang` attribute and Intl formatting.
 * Must stay out of translations.ts: importing that drags ~288KB of locale dictionaries
 * into the caller's bundle instead of loading them lazily.
 */
export const LANGUAGE_HTML_LANG: Record<LanguageCode, string> = {
  EN: "en",
  ZH: "zh-Hans",
  ZH_TW: "zh-Hant",
  HI: "hi",
  ES: "es",
  AR: "ar",
  FR: "fr",
  // Latin digits, as in every other language: the figures stay ones the inputs and the charts read back.
  BN: "bn-u-nu-latn",
  PT: "pt",
  RU: "ru",
  UR: "ur",
  ID: "id",
  DE: "de",
  JA: "ja",
  // Latin digits and the Gregorian calendar, so a date reads the same year as the charts and the receipts.
  FA: "fa-u-ca-gregory-nu-latn",
  SW: "sw",
  VI: "vi",
  TR: "tr",
  KO: "ko",
  HA: "ha",
  IT: "it",
  TH: "th-u-ca-gregory",
  PL: "pl",
  UK: "uk",
  NL: "nl",
  HE: "he",
  UZ: "uz",
  // Latin digits, as in every other language.
  MY: "my-u-nu-latn",
  AZ: "az",
  SI: "si",
  KK: "kk",
  LO: "lo",
  KY: "ky",
}

/**
 * Chrome ships no number or date data for these languages: it formats them as English, or as "M12 31" and "-3 d",
 * while the server formats them in full. Their figures and dates use English formatting on both sides, so every
 * browser shows the same thing and the server's page matches the one that hydrates.
 */
const ENGLISH_FORMATTING: ReadonlySet<LanguageCode> = new Set(["HA", "UZ", "MY", "AZ", "SI", "KK", "LO", "KY"])

/** The locale the number and date formatters use: the page's language, or English where browsers can't format it. */
export function intlLocaleFor(language: LanguageCode): string {
  return ENGLISH_FORMATTING.has(language) ? "en" : (LANGUAGE_HTML_LANG[language] ?? "en")
}

/** `display-preferences` mirrors this into `document.documentElement.dir`. */
const RTL_LANGUAGES: ReadonlySet<LanguageCode> = new Set(["AR", "UR", "FA", "HE"])

export function isRtlLanguage(language: LanguageCode): boolean {
  return RTL_LANGUAGES.has(language)
}

/** A right-to-left locale tag ("ar", "fa-u-…", "he", "ur"): its figures are held left to right. */
export function isRtlLocale(locale: string): boolean {
  return /^(ar|fa|he|ur)(-|$)/.test(locale)
}
