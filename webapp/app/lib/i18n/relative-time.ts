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

/** Intl.RelativeTimeFormat for the page's language, or the app's own words where browsers have none. */
export function relativeTimeFormatter(language: LanguageCode, options: Intl.RelativeTimeFormatOptions = {}): RelativeTimeFormatter {
  const words = OWN_WORDS[language]
  return words ? ownFormatter(words, options.numeric) : new Intl.RelativeTimeFormat(intlLocaleFor(language), options)
}
