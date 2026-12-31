"use client"

import { useMemo, type ReactNode } from "react"
import { CURRENCY_OPTIONS, LANGUAGE_OPTIONS, type CurrencyCode, type LanguageCode } from "./display-preferences"
import { CurrencyFlag } from "./currency-flag"
import { LANGUAGE_NATIVE_NAMES, LanguageFlag } from "./language-flag"
import { LANGUAGE_HTML_LANG } from "@/app/lib/i18n/language-html-lang"
import { currencySymbolFor } from "@/app/lib/currency/rates"
import { cn } from "@/lib/utils"

/** One row of the language or currency picker: what it shows, and the text its search reads. */
export type LocalePickerRow = {
  id: string
  /** The language's own name, or the currency code. */
  primary: string
  primaryLang?: string
  /** The currency's sign. */
  symbol?: string
  /** The language's or currency's name in the app's language (left out where it would repeat `primary`). */
  secondary?: string
  icon: ReactNode
  search: string
}

/** Where the app shows a currency as its code ("SAR 1,250"), the picker shows the country's own sign. */
const LOCAL_SIGNS: Partial<Record<CurrencyCode, string>> = {
  AED: "د.إ",
  AFN: "؋",
  ALL: "L",
  BHD: ".د.ب",
  BND: "B$",
  BSD: "B$",
  CVE: "$",
  DZD: "د.ج",
  HNL: "L",
  HTG: "G",
  JOD: "د.أ",
  KGS: "с",
  KWD: "ك.د",
  LKR: "₨",
  LYD: "ل.د",
  MAD: "د.م.",
  MDL: "L",
  MKD: "ден",
  MMK: "K",
  NIO: "C$",
  NPR: "₨",
  OMR: "ر.ع.",
  PGK: "K",
  QAR: "ر.ق",
  RSD: "дин",
  SAR: "ر.س",
  TMT: "m",
  TND: "د.ت",
  UZS: "soʻm",
  YER: "﷼",
}

/** Case and accents ignored, so "espanol" finds "Español". */
export function foldForSearch(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase()
}

export function filterPickerRows(rows: readonly LocalePickerRow[], query: string): readonly LocalePickerRow[] {
  const needle = foldForSearch(query.trim())
  return needle ? rows.filter((row) => row.search.includes(needle)) : rows
}

/** The tag without its digit and calendar choices ("bn-u-nu-latn" → "bn"), as Intl's name lists want it. */
const baseTag = (tag: string) => tag.split("-u-")[0]!

function displayNames(locale: string, type: "language" | "currency"): Intl.DisplayNames | null {
  try {
    return new Intl.DisplayNames([locale, "en"], { type, fallback: "none" })
  } catch {
    return null
  }
}

const capitalize = (text: string, locale: string) => text.charAt(0).toLocaleUpperCase(locale) + text.slice(1)

function nameOf(names: Intl.DisplayNames | null, code: string, locale: string): string | undefined {
  try {
    const name = names?.of(code)
    return name ? capitalize(name, locale) : undefined
  } catch {
    return undefined
  }
}

function appLocale(language: LanguageCode): string {
  return baseTag(LANGUAGE_HTML_LANG[language])
}

/** `language` is the app's, which the second names are written in. */
export function useLanguagePickerRows(language: LanguageCode, iconClassName: string): readonly LocalePickerRow[] {
  return useMemo(() => {
    const locale = appLocale(language)
    const here = displayNames(locale, "language")
    const english = displayNames("en", "language")
    return LANGUAGE_OPTIONS.map((option) => {
      const tag = baseTag(LANGUAGE_HTML_LANG[option.code])
      const own = LANGUAGE_NATIVE_NAMES[option.code]
      const local = nameOf(here, tag, locale) ?? option.label
      const inEnglish = nameOf(english, tag, "en") ?? option.label
      return {
        id: option.code,
        primary: own,
        primaryLang: LANGUAGE_HTML_LANG[option.code],
        secondary: foldForSearch(local) === foldForSearch(own) ? undefined : local,
        icon: <LanguageFlag code={option.code} className={iconClassName} />,
        search: foldForSearch([own, local, inEnglish, option.label, option.code].join(" ")),
      }
    })
  }, [language, iconClassName])
}

export function useCurrencyPickerRows(language: LanguageCode, iconClassName: string): readonly LocalePickerRow[] {
  return useMemo(() => {
    const locale = appLocale(language)
    const here = displayNames(locale, "currency")
    const english = displayNames("en", "currency")
    return CURRENCY_OPTIONS.map((option) => {
      const sign = currencySymbolFor(option.code).trim()
      const symbol = sign === option.code ? LOCAL_SIGNS[option.code] : sign
      const name = nameOf(here, option.code, locale)
      const inEnglish = nameOf(english, option.code, "en")
      return {
        id: option.code,
        primary: option.code,
        symbol,
        secondary: name,
        icon: <CurrencyFlag code={option.code} className={iconClassName} />,
        search: foldForSearch([option.code, symbol ?? "", name ?? "", inEnglish ?? ""].join(" ")),
      }
    })
  }, [language, iconClassName])
}

/** A row's words: the code or own name, then the sign and the name, muted and cut to one line. */
export function LocalePickerRowText({ row }: { row: LocalePickerRow }) {
  return (
    <span className="flex min-w-0 flex-1 items-baseline gap-2">
      {/* Currencies keep their codes and signs in even columns, so the names line up. */}
      <span lang={row.primaryLang} className={cn("shrink-0", row.primaryLang ? null : "w-[2.6em]")}>
        {row.primary}
      </span>
      {row.primaryLang ? null : (
        // The column follows the page's side; the sign inside keeps its own direction (د.إ).
        <span className="w-[3.4em] shrink-0 overflow-hidden whitespace-nowrap text-muted-foreground">
          <bdi>{row.symbol}</bdi>
        </span>
      )}
      {row.secondary ? <span className="min-w-0 truncate text-[0.92em] text-muted-foreground">{row.secondary}</span> : null}
    </span>
  )
}
