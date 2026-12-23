"use client"

import { useId } from "react"
import type { LanguageCode } from "./display-preferences"
import { CurrencyFlag } from "./currency-flag"

/** Each language in its own name, so a reader finds theirs whatever the page's language is (header and phone menu). */
export const LANGUAGE_NATIVE_NAMES: Record<LanguageCode, string> = {
  EN: "English",
  ZH: "中文",
  ES: "Español",
  AR: "العربية",
  DE: "Deutsch",
  HI: "हिन्दी",
  TR: "Türkçe",
  NL: "Nederlands",
  FR: "Français",
  ID: "Bahasa Indonesia",
  JA: "日本語",
  KO: "한국어",
  PT: "Português",
  RU: "Русский",
}

/**
 * A language's flag, round like the currency flags (Josue, 22 Dec: English shows the US flag). Languages whose country
 * already has a currency flag reuse it; the others are drawn here. Drawn, not emoji: Windows shows emoji flags as letters.
 */
const SHARED_WITH_CURRENCY = {
  EN: "USD",
  ZH: "CNY",
  HI: "INR",
  ID: "IDR",
  JA: "JPY",
  KO: "KRW",
  PT: "BRL",
} as const satisfies Partial<Record<LanguageCode, Parameters<typeof CurrencyFlag>[0]["code"]>>

export function LanguageFlag({ code, className = "size-5" }: { code: LanguageCode; className?: string }) {
  const id = useId().replace(/:/g, "")
  const shared = SHARED_WITH_CURRENCY[code as keyof typeof SHARED_WITH_CURRENCY]
  if (shared) return <CurrencyFlag code={shared} className={className} />
  const clip = `lang-flag-${code}-${id}`
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <defs>
        <clipPath id={clip}>
          <circle cx="12" cy="12" r="10" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>{DRAWN[code as keyof typeof DRAWN]?.() ?? <rect width="24" height="24" fill="#cbd5e1" />}</g>
      <circle cx="12" cy="12" r="10" fill="none" className="stroke-black/20 dark:stroke-white/15" strokeWidth="1" />
    </svg>
  )
}

const stripes = (colors: readonly string[], vertical = false) => {
  const size = 24 / colors.length
  return colors.map((fill, index) =>
    vertical ? (
      <rect key={index} x={index * size} width={size} height="24" fill={fill} />
    ) : (
      <rect key={index} y={index * size} width="24" height={size} fill={fill} />
    ),
  )
}

const DRAWN = {
  DE: () => <>{stripes(["#1f1f1f", "#dd2c2c", "#f5c518"])}</>,
  NL: () => <>{stripes(["#ae1c28", "#ffffff", "#21468b"])}</>,
  RU: () => <>{stripes(["#ffffff", "#1c57a7", "#d52b1e"])}</>,
  FR: () => <>{stripes(["#1f4ba5", "#ffffff", "#e1343f"], true)}</>,
  ES: () => (
    <>
      <rect width="24" height="24" fill="#c60b1e" />
      <rect y="6" width="24" height="12" fill="#ffc400" />
    </>
  ),
  TR: () => (
    <>
      <rect width="24" height="24" fill="#e30a17" />
      <circle cx="10" cy="12" r="5" fill="#ffffff" />
      <circle cx="11.3" cy="12" r="4" fill="#e30a17" />
      <polygon
        fill="#ffffff"
        points="15.5,12 17.9,11.2 17.9,8.7 19.4,10.7 21.8,9.9 20.3,12 21.8,14.1 19.4,13.3 17.9,15.3 17.9,12.8"
      />
    </>
  ),
  // Arabic: Saudi Arabia's green field with its white sword.
  AR: () => (
    <>
      <rect width="24" height="24" fill="#006c35" />
      <rect x="6" y="9" width="12" height="1.4" rx="0.7" fill="#ffffff" />
      <rect x="6" y="14" width="11" height="1" rx="0.5" fill="#ffffff" />
      <rect x="16.5" y="13.4" width="1" height="2.2" fill="#ffffff" />
    </>
  ),
} as const
