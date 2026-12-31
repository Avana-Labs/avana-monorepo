"use client"

import { useId } from "react"
import type { LanguageCode } from "./display-preferences"
import { CurrencyFlag } from "./currency-flag"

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

/** A five-point star centred on (cx, cy) with outer radius r. */
const star = (cx: number, cy: number, r: number) => {
  const points: string[] = []
  for (let i = 0; i < 10; i += 1) {
    const radius = i % 2 === 0 ? r : r * 0.4
    const angle = (Math.PI / 5) * i - Math.PI / 2
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy + radius * Math.sin(angle)).toFixed(2)}`)
  }
  return `M${points.join("L")}Z`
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
  AR: () => (
    <>
      <rect width="24" height="24" fill="#006c35" />
      <rect x="6" y="9" width="12" height="1.4" rx="0.7" fill="#ffffff" />
      <rect x="6" y="14" width="11" height="1" rx="0.5" fill="#ffffff" />
      <rect x="16.5" y="13.4" width="1" height="2.2" fill="#ffffff" />
    </>
  ),
  ZH_TW: () => (
    <>
      <rect width="24" height="24" fill="#de1f3f" />
      <rect width="12.5" height="12" fill="#1f2f9a" />
      <circle cx="6.8" cy="6.6" r="2.9" fill="#ffffff" />
      <circle cx="6.8" cy="6.6" r="2" fill="#1f2f9a" />
      <circle cx="6.8" cy="6.6" r="1.6" fill="#ffffff" />
    </>
  ),
  BN: () => (
    <>
      <rect width="24" height="24" fill="#006a4e" />
      <circle cx="10.8" cy="12" r="4.8" fill="#f42a41" />
    </>
  ),
  UR: () => (
    <>
      <rect width="24" height="24" fill="#01411c" />
      <rect width="6" height="24" fill="#ffffff" />
      <circle cx="14.6" cy="12.4" r="4.6" fill="#ffffff" />
      <circle cx="16" cy="11.2" r="4" fill="#01411c" />
      <path d={star(17.4, 9.6, 1.5)} fill="#ffffff" />
    </>
  ),
  FA: () => (
    <>
      {stripes(["#239f40", "#ffffff", "#da0000"])}
      <circle cx="12" cy="12" r="1.8" fill="none" stroke="#da0000" strokeWidth="0.9" />
    </>
  ),
  SW: () => (
    <>
      {stripes(["#1f1f1f", "#bb0000", "#006600"])}
      <rect y="7.6" width="24" height="0.8" fill="#ffffff" />
      <rect y="15.6" width="24" height="0.8" fill="#ffffff" />
      <ellipse cx="12" cy="12" rx="2.6" ry="5" fill="#bb0000" />
      <ellipse cx="12" cy="12" rx="1" ry="3.6" fill="#1f1f1f" />
    </>
  ),
  VI: () => (
    <>
      <rect width="24" height="24" fill="#da251d" />
      <path d={star(12, 12.4, 5)} fill="#ffcd00" />
    </>
  ),
  HA: () => <>{stripes(["#008751", "#ffffff", "#008751"], true)}</>,
  IT: () => <>{stripes(["#009246", "#ffffff", "#ce2b37"], true)}</>,
  TH: () => (
    <>
      <rect width="24" height="24" fill="#a51931" />
      <rect y="4" width="24" height="16" fill="#f4f5f8" />
      <rect y="8" width="24" height="8" fill="#2d2a4a" />
    </>
  ),
  PL: () => <>{stripes(["#ffffff", "#dc143c"])}</>,
  UK: () => <>{stripes(["#0057b7", "#ffd700"])}</>,
  HE: () => (
    <>
      <rect width="24" height="24" fill="#ffffff" />
      <rect y="3.4" width="24" height="2.6" fill="#0038b8" />
      <rect y="18" width="24" height="2.6" fill="#0038b8" />
      <path
        d="M12 8.2l3.3 5.7H8.7zM12 15.8l-3.3-5.7h6.6z"
        fill="none"
        stroke="#0038b8"
        strokeWidth="0.8"
        strokeLinejoin="round"
      />
    </>
  ),
} as const
