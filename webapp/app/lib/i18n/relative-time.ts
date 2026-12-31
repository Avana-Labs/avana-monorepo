import type { LanguageCode } from "@/app/components/display-preferences"
import { intlLocaleFor } from "./language-html-lang"

type Unit = "second" | "minute" | "hour" | "day" | "week"

/** One unit's words: one form, or [singular, plural] where the language changes the word with the number. */
type Form = string | readonly [string, string]

type RelativeWords = { past: Record<Unit, Form>; future: Record<Unit, Form>; now: string }

export type RelativeTimeFormatter = { format(value: number, unit: Unit): string }

/**
 * "5 minutes ago" and "in 3 days" for the languages whose numbers and dates browsers format as English
 * (intlLocaleFor): Chrome has no relative-time words for them, so the app carries its own. The same words on the
 * server and in every browser, so the page that hydrates matches the server's.
 */
const OWN_WORDS: Partial<Record<LanguageCode, RelativeWords>> = {
  HA: {
    past: {
      second: ["daƙiƙa {n} da ta gabata", "daƙiƙoƙi {n} da suka gabata"],
      minute: ["minti {n} da ya gabata", "mintuna {n} da suka gabata"],
      hour: ["awa {n} da ta gabata", "awanni {n} da suka gabata"],
      day: ["kwana {n} da ya gabata", "kwanaki {n} da suka gabata"],
      week: ["mako {n} da ya gabata", "makonni {n} da suka gabata"],
    },
    future: {
      second: ["cikin daƙiƙa {n}", "cikin daƙiƙoƙi {n}"],
      minute: ["cikin minti {n}", "cikin mintuna {n}"],
      hour: ["cikin awa {n}", "cikin awanni {n}"],
      day: ["cikin kwana {n}", "cikin kwanaki {n}"],
      week: ["cikin mako {n}", "cikin makonni {n}"],
    },
    now: "yanzu",
  },
  UZ: {
    past: { second: "{n} soniya oldin", minute: "{n} daqiqa oldin", hour: "{n} soat oldin", day: "{n} kun oldin", week: "{n} hafta oldin" },
    future: {
      second: "{n} soniyadan keyin",
      minute: "{n} daqiqadan keyin",
      hour: "{n} soatdan keyin",
      day: "{n} kundan keyin",
      week: "{n} haftadan keyin",
    },
    now: "hozir",
  },
  MY: {
    past: {
      second: "ပြီးခဲ့သည့် {n} စက္ကန့်",
      minute: "ပြီးခဲ့သည့် {n} မိနစ်",
      hour: "ပြီးခဲ့သည့် {n} နာရီ",
      day: "ပြီးခဲ့သည့် {n} ရက်",
      week: "ပြီးခဲ့သည့် {n} ပတ်",
    },
    future: {
      second: "{n} စက္ကန့်အတွင်း",
      minute: "{n} မိနစ်အတွင်း",
      hour: "{n} နာရီအတွင်း",
      day: "{n} ရက်အတွင်း",
      week: "{n} ပတ်အတွင်း",
    },
    now: "ယခု",
  },
  AZ: {
    past: { second: "{n} saniyə öncə", minute: "{n} dəqiqə öncə", hour: "{n} saat öncə", day: "{n} gün öncə", week: "{n} həftə öncə" },
    future: {
      second: "{n} saniyə ərzində",
      minute: "{n} dəqiqə ərzində",
      hour: "{n} saat ərzində",
      day: "{n} gün ərzində",
      week: "{n} həftə ərzində",
    },
    now: "indi",
  },
  SI: {
    past: {
      second: "තත්පර {n}කට පෙර",
      minute: "මිනිත්තු {n}කට පෙර",
      hour: "පැය {n}කට පෙර",
      day: "දින {n}කට පෙර",
      week: "සති {n}කට පෙර",
    },
    future: { second: "තත්පර {n}කින්", minute: "මිනිත්තු {n}කින්", hour: "පැය {n}කින්", day: "දින {n}කින්", week: "සති {n}කින්" },
    now: "දැන්",
  },
  KK: {
    past: { second: "{n} сек. бұрын", minute: "{n} мин. бұрын", hour: "{n} сағ. бұрын", day: "{n} күн бұрын", week: "{n} апта бұрын" },
    future: {
      second: "{n} сек. кейін",
      minute: "{n} мин. кейін",
      hour: "{n} сағ. кейін",
      day: "{n} күннен кейін",
      week: "{n} аптадан кейін",
    },
    now: "қазір",
  },
  LO: {
    past: { second: "{n} ວິ. ກ່ອນ", minute: "{n} ນທ. ກ່ອນ", hour: "{n} ຊມ. ກ່ອນ", day: "{n} ມື້ກ່ອນ", week: "{n} ອທ. ກ່ອນ" },
    future: { second: "ໃນອີກ {n} ວິ.", minute: "ໃນອີກ {n} ນທ.", hour: "ໃນອີກ {n} ຊມ.", day: "ໃນອີກ {n} ມື້", week: "ໃນອີກ {n} ອທ." },
    now: "ຕອນນີ້",
  },
  KY: {
    past: { second: "{n} сек. мурун", minute: "{n} мүн. мурун", hour: "{n} саат мурун", day: "{n} күн мурун", week: "{n} апта мурун" },
    future: {
      second: "{n} сек. кийин",
      minute: "{n} мүн. кийин",
      hour: "{n} сааттан кийин",
      day: "{n} күндөн кийин",
      week: "{n} аптадан кийин",
    },
    now: "азыр",
  },
}

const COUNT = new Intl.NumberFormat("en")

function ownFormatter(words: RelativeWords, numeric: Intl.RelativeTimeFormatOptions["numeric"]): RelativeTimeFormatter {
  return {
    format(value, unit) {
      if (value === 0 && numeric === "auto") return words.now
      const past = value < 0 || Object.is(value, -0)
      const n = Math.abs(value)
      const form = (past ? words.past : words.future)[unit]
      const text = typeof form === "string" ? form : n === 1 ? form[0] : form[1]
      return text.replace("{n}", COUNT.format(n))
    },
  }
}

/** Arabic counts: the noun alone for 1, its dual for 2, the plural for 3–10, the singular (accusative) for 11–99. */
function arabicCount(n: number, [one, two, few, many, hundred]: readonly [string, string, string, string, string]) {
  if (n === 1) return one
  if (n === 2) return two
  const rest = n % 100
  if (rest >= 3 && rest <= 10) return `${COUNT.format(n)} ${few}`
  return `${COUNT.format(n)} ${rest >= 11 ? many : hundred}`
}

/**
 * How long ago, in the few words a table's Time cell holds at full size ("5 Std.", "14 дн.", "siku 14"): the
 * languages whose "… ago" runs past the column. The column itself says these are past times, as "5h" does on social
 * apps in each language. Languages not listed keep their usual words.
 */
const COMPACT_AGO: Partial<Record<LanguageCode, (n: number, unit: Unit) => string>> = {
  DE: (n, unit) => {
    const count = COUNT.format(n)
    if (unit === "second") return `${count} Sek.`
    if (unit === "minute") return `${count} Min.`
    if (unit === "hour") return `${count} Std.`
    if (unit === "day") return n === 1 ? `${count} Tag` : `${count} Tage`
    return n === 1 ? `${count} Woche` : `${count} Wochen`
  },
  RU: (n, unit) => `${COUNT.format(n)} ${{ second: "сек.", minute: "мин.", hour: "ч", day: "дн.", week: "нед." }[unit]}`,
  SW: (n, unit) => `${{ second: "sek.", minute: "dak.", hour: "saa", day: "siku", week: "wiki" }[unit]} ${COUNT.format(n)}`,
  HA: (n, unit) => `${{ second: "sakan", minute: "minti", hour: "awa", day: "rana", week: "mako" }[unit]} ${COUNT.format(n)}`,
  SI: (n, unit) => `${{ second: "තත්.", minute: "මිනි.", hour: "පැය", day: "දින", week: "සති" }[unit]} ${COUNT.format(n)}`,
  MY: (n, unit) => `${COUNT.format(n)} ${{ second: "စက္ကန့်", minute: "မိနစ်", hour: "နာရီ", day: "ရက်", week: "ပတ်" }[unit]}`,
  UZ: (n, unit) => `${COUNT.format(n)} ${{ second: "s", minute: "daq.", hour: "soat", day: "kun", week: "hafta" }[unit]}`,
  AZ: (n, unit) => `${COUNT.format(n)} ${{ second: "san.", minute: "dəq.", hour: "saat", day: "gün", week: "həftə" }[unit]}`,
  KK: (n, unit) => `${COUNT.format(n)} ${{ second: "сек.", minute: "мин.", hour: "сағ.", day: "күн", week: "апта" }[unit]}`,
  KY: (n, unit) => `${COUNT.format(n)} ${{ second: "сек.", minute: "мүн.", hour: "саат", day: "күн", week: "апта" }[unit]}`,
  LO: (n, unit) => `${COUNT.format(n)} ${{ second: "ວິນາທີ", minute: "ນາທີ", hour: "ຊມ.", day: "ມື້", week: "ອາທິດ" }[unit]}`,
  UR: (n, unit) => {
    const count = COUNT.format(n)
    if (unit === "second") return `${count} سیکنڈ`
    if (unit === "minute") return `${count} منٹ`
    if (unit === "hour") return n === 1 ? `${count} گھنٹہ` : `${count} گھنٹے`
    if (unit === "day") return `${count} دن`
    return n === 1 ? `${count} ہفتہ` : `${count} ہفتے`
  },
  AR: (n, unit) =>
    arabicCount(
      n,
      {
        second: ["ثانية", "ثانيتان", "ثوانٍ", "ثانية", "ثانية"],
        minute: ["دقيقة", "دقيقتان", "دقائق", "دقيقة", "دقيقة"],
        hour: ["ساعة", "ساعتان", "ساعات", "ساعة", "ساعة"],
        day: ["يوم", "يومان", "أيام", "يومًا", "يوم"],
        week: ["أسبوع", "أسبوعان", "أسابيع", "أسبوعًا", "أسبوع"],
      }[unit] as [string, string, string, string, string],
    ),
}

/** A table cell's "how long ago" in the language's short words, or null where its usual words fit (relativeTimeFormatter). */
export function compactAgo(language: LanguageCode, count: number, unit: Unit): string | null {
  const words = COMPACT_AGO[language]
  return words ? words(Math.abs(count), unit) : null
}

/** Intl.RelativeTimeFormat for the page's language, or the app's own words where browsers have none. */
export function relativeTimeFormatter(language: LanguageCode, options: Intl.RelativeTimeFormatOptions = {}): RelativeTimeFormatter {
  const words = OWN_WORDS[language]
  return words ? ownFormatter(words, options.numeric) : new Intl.RelativeTimeFormat(intlLocaleFor(language), options)
}
