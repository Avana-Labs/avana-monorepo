"use client"

import { useId } from "react"
import type { LanguageCode } from "./display-preferences"
import { CurrencyFlag } from "./currency-flag"
import { COUNTRY_FLAGS, type CountryFlag } from "./flag-drawings"

export const LANGUAGE_NATIVE_NAMES: Record<LanguageCode, string> = {
  EN: "English",
  ZH: "简体中文",
  ZH_TW: "繁體中文",
  HI: "हिन्दी",
  ES: "Español",
  AR: "العربية",
  FR: "Français",
  BN: "বাংলা",
  PT: "Português",
  RU: "Русский",
  UR: "اردو",
  ID: "Bahasa Indonesia",
  DE: "Deutsch",
  JA: "日本語",
  FA: "فارسی",
  SW: "Kiswahili",
  VI: "Tiếng Việt",
  TR: "Türkçe",
  KO: "한국어",
  HA: "Hausa",
  IT: "Italiano",
  TH: "ไทย",
  PL: "Polski",
  UK: "Українська",
  NL: "Nederlands",
  HE: "עברית",
  UZ: "Oʻzbekcha",
  MY: "မြန်မာစာ",
  AZ: "Azərbaycan",
  SI: "සිංහල",
  KK: "Қазақша",
  LO: "ລາວ",
  KY: "Кыргызча",
}

/** A language's flag, round like the currency flags (English shows the US flag). */
const SHARED_WITH_CURRENCY = {
  EN: "USD",
  ZH: "CNY",
  HI: "INR",
  ID: "IDR",
  JA: "JPY",
  KO: "KRW",
  PT: "BRL",
} as const satisfies Partial<Record<LanguageCode, Parameters<typeof CurrencyFlag>[0]["code"]>>

const LANGUAGE_COUNTRY = {
  DE: "DE",
  NL: "NL",
  RU: "RU",
  FR: "FR",
  ES: "ES",
  TR: "TR",
  AR: "SA",
  ZH_TW: "TW",
  BN: "BD",
  UR: "PK",
  FA: "IR",
  SW: "KE",
  VI: "VN",
  HA: "NG",
  IT: "IT",
  TH: "TH",
  PL: "PL",
  UK: "UA",
  HE: "IL",
  UZ: "UZ",
  MY: "MM",
  AZ: "AZ",
  SI: "LK",
  KK: "KZ",
  LO: "LA",
  KY: "KG",
} as const satisfies Partial<Record<LanguageCode, CountryFlag>>

export function LanguageFlag({ code, className = "size-5" }: { code: LanguageCode; className?: string }) {
  const id = useId().replace(/:/g, "")
  const shared = SHARED_WITH_CURRENCY[code as keyof typeof SHARED_WITH_CURRENCY]
  if (shared) return <CurrencyFlag code={shared} className={className} />
  const country = LANGUAGE_COUNTRY[code as keyof typeof LANGUAGE_COUNTRY]
  const clip = `lang-flag-${code}-${id}`
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <defs>
        <clipPath id={clip}>
          <circle cx="12" cy="12" r="10" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>{country ? COUNTRY_FLAGS[country]() : <rect width="24" height="24" fill="#cbd5e1" />}</g>
      <circle cx="12" cy="12" r="10" fill="none" className="stroke-black/20 dark:stroke-white/15" strokeWidth="1" />
    </svg>
  )
}
