// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
// Ask AI's personal touches: the language a message is written in, the offer to show Avana in it (with that language's
// currency), and the ask for a name when the person has not set one. The app applies what an answer settles (the
// language and currency as its globe panel does, the name through the profile's own save).
import { v } from "convex/values"
import { routeAskAITurn } from "./domainGate"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"
import { yesNoAnyLanguage } from "./yesNo"

/** The app's languages (webapp `LANGUAGE_OPTIONS`): code, English name and the ISO code a browser writes. */
export const APP_LANGUAGES = {
  EN: { name: "English", iso: "en" },
  ZH: { name: "Simplified Chinese", iso: "zh" },
  ZH_TW: { name: "Traditional Chinese", iso: "zh" },
  HI: { name: "Hindi", iso: "hi" },
  ES: { name: "Spanish", iso: "es" },
  AR: { name: "Arabic", iso: "ar" },
  FR: { name: "French", iso: "fr" },
  BN: { name: "Bengali", iso: "bn" },
  PT: { name: "Portuguese", iso: "pt" },
  RU: { name: "Russian", iso: "ru" },
  UR: { name: "Urdu", iso: "ur" },
  ID: { name: "Indonesian", iso: "id" },
  DE: { name: "German", iso: "de" },
  JA: { name: "Japanese", iso: "ja" },
  FA: { name: "Persian", iso: "fa" },
  SW: { name: "Swahili", iso: "sw" },
  VI: { name: "Vietnamese", iso: "vi" },
  TR: { name: "Turkish", iso: "tr" },
  KO: { name: "Korean", iso: "ko" },
  HA: { name: "Hausa", iso: "ha" },
  IT: { name: "Italian", iso: "it" },
  TH: { name: "Thai", iso: "th" },
  PL: { name: "Polish", iso: "pl" },
  UK: { name: "Ukrainian", iso: "uk" },
  NL: { name: "Dutch", iso: "nl" },
  HE: { name: "Hebrew", iso: "he" },
  UZ: { name: "Uzbek", iso: "uz" },
  MY: { name: "Burmese", iso: "my" },
  AZ: { name: "Azerbaijani", iso: "az" },
  SI: { name: "Sinhala", iso: "si" },
  KK: { name: "Kazakh", iso: "kk" },
  LO: { name: "Lao", iso: "lo" },
  KY: { name: "Kyrgyz", iso: "ky" },
} as const

export type AppLanguage = keyof typeof APP_LANGUAGES

export const isAppLanguage = (code: unknown): code is AppLanguage => typeof code === "string" && Object.hasOwn(APP_LANGUAGES, code)

/** The currencies the app shows amounts in (webapp `CURRENCY_OPTIONS`). */
export const APP_CURRENCIES = new Set(
  "USD AED AFN ALL AOA ARS AUD AZN BAM BDT BHD BIF BND BOB BRL BSD BWP BZD CAD CDF CHF CLP CNY COP CRC CVE DJF DOP DZD EGP ERN EUR GBP GHS GMD GNF GTQ HKD HNL HTG IDR ILS INR JMD JOD JPY KES KGS KHR KMF KRW KWD KYD KZT LAK LKR LRD LYD MAD MDL MGA MKD MMK MNT MRU MWK MXN MZN NAD NGN NIO NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RSD RUB RWF SAR SGD SOS THB TJS TMT TND TRY TTD TWD TZS UAH UGX UZS VND XAF XOF YER ZAR ZMW".split(" "),
)

/** Each language's currency where it is spoken most (Spanish: Mexico, Portuguese: Brazil, Arabic: Egypt). */
const LANGUAGE_CURRENCY: Record<AppLanguage, string> = {
  EN: "USD", ZH: "CNY", ZH_TW: "TWD", HI: "INR", ES: "MXN", AR: "EGP", FR: "EUR", BN: "BDT", PT: "BRL", RU: "RUB", UR: "PKR",
  ID: "IDR", DE: "EUR", JA: "JPY", FA: "IRR", SW: "TZS", VI: "VND", TR: "TRY", KO: "KRW", HA: "NGN", IT: "EUR", TH: "THB",
  PL: "PLN", UK: "UAH", NL: "EUR", HE: "ILS", UZ: "UZS", MY: "MMK", AZ: "AZN", SI: "LKR", KK: "KZT", LO: "LAK", KY: "KGS",
}

/** A country's currency, for the browser's region ("es-MX" is Mexico). */
const REGION_CURRENCY: Record<string, string> = {
  US: "USD", GB: "GBP", CA: "CAD", AU: "AUD", NZ: "NZD", IE: "EUR", IN: "INR", NG: "NGN", ZA: "ZAR", SG: "SGD", PH: "PHP", KE: "KES",
  GH: "GHS", UG: "UGX", TZ: "TZS", JM: "JMD", TT: "TTD", PK: "PKR", BD: "BDT", HK: "HKD", MY: "MYR", ES: "EUR", MX: "MXN", AR: "ARS",
  CO: "COP", CL: "CLP", PE: "PEN", VE: "VES", EC: "USD", GT: "GTQ", CR: "CRC", DO: "DOP", HN: "HNL", NI: "NIO", PA: "PAB", PY: "PYG",
  BO: "BOB", UY: "UYU", SV: "USD", PR: "USD", PT: "EUR", BR: "BRL", AO: "AOA", MZ: "MZN", CV: "CVE", FR: "EUR", BE: "EUR", LU: "EUR",
  CH: "CHF", MC: "EUR", SN: "XOF", CI: "XOF", ML: "XOF", BF: "XOF", NE: "XOF", BJ: "XOF", TG: "XOF", CM: "XAF", GA: "XAF", CG: "XAF",
  TD: "XAF", CF: "XAF", CD: "CDF", MG: "MGA", HT: "HTG", RW: "RWF", BI: "BIF", DJ: "DJF", KM: "KMF", GN: "GNF", MA: "MAD", DZ: "DZD",
  TN: "TND", DE: "EUR", AT: "EUR", LI: "CHF", IT: "EUR", SM: "EUR", NL: "EUR", SR: "USD", SA: "SAR", AE: "AED", EG: "EGP", JO: "JOD",
  KW: "KWD", QA: "QAR", BH: "BHD", OM: "OMR", LY: "LYD", YE: "YER", IQ: "IQD", LB: "LBP", SD: "SDG", SO: "SOS", MR: "MRU", IL: "ILS",
  CN: "CNY", TW: "TWD", RU: "RUB", BY: "BYN", KZ: "KZT", KG: "KGS", UA: "UAH", AF: "AFN", IR: "IRR", TJ: "TJS",
  ID: "IDR", VN: "VND", TR: "TRY", CY: "EUR", KR: "KRW", JP: "JPY", TH: "THB", PL: "PLN", UZ: "UZS", MM: "MMK", AZ: "AZN", LK: "LKR",
  LA: "LAK",
}

/**
 * The currency a switch to `language` shows amounts in: the browser's region when it speaks that language ("es-MX" →
 * MXN), else the language's own, and only one the app has. None when the person picked a currency of their own (any
 * but the USD every browser starts on) or it is already the one shown.
 */
export function currencyForLanguage(language: AppLanguage, asker: { region?: string; currency?: string } = {}): string | undefined {
  if (asker.currency && asker.currency !== "USD") return undefined
  const [iso, region] = (asker.region ?? "").replace("_", "-").split("-")
  const regional = iso?.toLowerCase() === APP_LANGUAGES[language].iso && region ? REGION_CURRENCY[region.toUpperCase()] : undefined
  const currency = [regional, LANGUAGE_CURRENCY[language]].find((code): code is string => Boolean(code && APP_CURRENCIES.has(code)))
  return currency && currency !== (asker.currency ?? "USD") ? currency : undefined
}

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0

// Characters only the Traditional or only the Simplified script writes.
const TRADITIONAL = /[這們個說會與錢價對應該時還進開關問題請幫買賣帳號餘額總數據點種從後來過讓現麼嗎這裡實際學習經濟擔保貸款額戶級變]/gu
const SIMPLIFIED = /[这们个说会与钱价对应该时还进开关问题请帮买卖账号余额总数据点种从后来过让现么吗这里实际学习经济担保贷款额户级变]/gu

/** A Latin-script language's marks: letters it alone writes, and its everyday small words. */
const LATIN: Array<{ code: AppLanguage; letters?: RegExp; words: string[] }> = [
  { code: "VI", letters: /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/giu, words: ["tôi", "của", "là", "có", "không", "bao", "nhiêu", "gì", "và", "được", "cho"] },
  { code: "AZ", letters: /[əƏ]/gu, words: ["mənim", "nə", "necə", "var", "və", "üçün", "bu", "mən", "neçə"] },
  { code: "TR", letters: /[ğıİş]/gu, words: ["ne", "bir", "ve", "benim", "nasıl", "mı", "mi", "için", "kaç", "bu", "var", "ben", "nedir"] },
  { code: "PL", letters: /[ąćęłńśźż]/giu, words: ["jest", "moje", "mój", "moja", "ile", "jak", "czy", "co", "mam", "się", "nie", "na", "dla"] },
  { code: "DE", letters: /[äöüß]/giu, words: ["ich", "ist", "mein", "meine", "wie", "viel", "und", "nicht", "kann", "was", "der", "die", "das", "ein", "eine", "habe", "bitte"] },
  { code: "FR", letters: /[âçèêëîïôûùÿœ]/giu, words: ["je", "mon", "mes", "est", "le", "la", "les", "combien", "quel", "quelle", "puis", "pour", "avec", "des", "une", "un", "et", "mais", "ai", "ma", "sur", "du", "c'est", "qu'est-ce"] },
  { code: "ES", letters: /[ñ¿¡]/giu, words: ["el", "la", "mi", "mis", "cuánto", "cuanto", "qué", "es", "de", "y", "para", "puedo", "tengo", "cómo", "los", "las", "una", "un", "con", "por", "está", "hay", "cuál"] },
  { code: "PT", letters: /[ãõ]/giu, words: ["meu", "minha", "quanto", "qual", "é", "não", "posso", "tenho", "como", "para", "com", "os", "as", "uma", "um", "você", "está", "do", "da", "em", "e"] },
  { code: "IT", letters: /[ìò]/giu, words: ["il", "mio", "mia", "quanto", "quale", "è", "che", "posso", "sono", "della", "per", "non", "come", "ho", "un", "una", "e", "di"] },
  { code: "NL", words: ["ik", "mijn", "wat", "is", "hoeveel", "de", "het", "een", "kan", "niet", "en", "van", "hoe", "heb", "mij", "waar"] },
  { code: "ID", words: ["saya", "berapa", "apa", "yang", "dan", "bisa", "ini", "itu", "di", "ke", "dengan", "untuk", "bagaimana", "tidak", "aku", "ada", "mana"] },
  { code: "SW", words: ["yangu", "ni", "nini", "kiasi", "gani", "na", "ya", "wa", "je", "nina", "nataka", "kwa", "hii", "salio", "yako", "vipi", "habari"] },
  { code: "HA", letters: /[ɓɗƙ]/giu, words: ["ne", "na", "ina", "nawa", "yaya", "menene", "ka", "ki", "da", "ta", "wannan", "zan", "nake", "kake", "nawa"] },
  { code: "UZ", letters: /[og][ʻ‘]/giu, words: ["qancha", "mening", "qanday", "nima", "bilan", "uchun", "bu", "men", "bor", "emas"] },
  { code: "EN", words: ["the", "what", "how", "my", "is", "can", "i", "you", "much", "do", "of", "to", "and", "for", "show", "me", "are", "does", "which", "should", "will"] },
]

/**
 * The app language a message is written in, or none when it is too short or mixed to tell ("ok", "GHO?", a name).
 * Scripts of their own settle it at once; a Latin-script message needs two of a language's marks and more than the next.
 */
export function detectAppLanguage(text: string): AppLanguage | undefined {
  const plain = text.replace(/https?:\/\/\S+|0x[0-9a-f]{6,}/gi, " ")
  if (/[\u3040-\u30ff]/u.test(plain)) return "JA"
  if (/[\uac00-\ud7af\u1100-\u11ff]/u.test(plain)) return "KO"
  const han = count(plain, /\p{Script=Han}/gu)
  if (han >= 2) return count(plain, TRADITIONAL) > count(plain, SIMPLIFIED) ? "ZH_TW" : "ZH"
  if (/[\u0e80-\u0eff]/u.test(plain)) return "LO"
  if (/[\u0e00-\u0e7f]/u.test(plain)) return "TH"
  if (/[\u1000-\u109f]/u.test(plain)) return "MY"
  if (/[\u0d80-\u0dff]/u.test(plain)) return "SI"
  if (/[\u0980-\u09ff]/u.test(plain)) return "BN"
  if (/[\u0900-\u097f]/u.test(plain)) return "HI"
  if (/[\u0590-\u05ff]/u.test(plain)) return "HE"
  if (/[\u0600-\u06ff\u0750-\u077f\ufb50-\ufdff\ufe70-\ufeff]/u.test(plain)) {
    if (/[ٹڈڑںےۓہھ]/u.test(plain)) return "UR"
    if (/[پچژگیک]/u.test(plain) && !/[يكة]/u.test(plain)) return "FA"
    return "AR"
  }
  if (/\p{Script=Cyrillic}/u.test(plain)) {
    if (/[ўҳ]/iu.test(plain)) return "UZ"
    if (/[әғқұһ]/iu.test(plain)) return "KK"
    if (/[ңөү]/iu.test(plain)) return "KY"
    if (/[іїєґ]/iu.test(plain)) return "UK"
    return "RU"
  }
  const lower = plain.toLowerCase()
  const words = lower.match(/[\p{L}'’]+/gu)?.map((word) => word.replace(/’/g, "'")) ?? []
  if (words.length < 3) return undefined
  const scores = LATIN.map(({ code, letters, words: small }) => ({
    code,
    score: (letters ? count(lower, letters) * 2 : 0) + words.filter((word) => small.includes(word)).length,
  })).sort((a, b) => b.score - a.score)
  const [best, next] = scores
  // Too few marks, or two languages as likely as each other: none is named.
  if (!best || best.score < 2 || best.score <= (next?.score ?? 0)) return undefined
  return best.code
}

/** The answer's language, when it can be named: the languages' own note ("LANGUAGE: …") then says which. */
export function languageName(code: AppLanguage): string {
  return APP_LANGUAGES[code].name
}

/** Yes and no in the app's languages the card yes-words do not read, for a reply to Ask AI's own offer alone. */
const OFFER_REPLIES: Record<"yes" | "no", string[]> = {
  yes: [
    "হ্যাঁ", "হাঁ", "জি", "ঠিক আছে", "ہاں", "جی", "جی ہاں", "ٹھیک ہے", "بله", "آره", "باشه", "ya", "iya", "boleh", "ndiyo", "ndio", "sawa", "có", "vâng", "đồng ý", "được",
    "na'am", "to", "sì", "si", "certo", "va bene", "ใช่", "ได้", "ตกลง", "ใช่ครับ", "ใช่ค่ะ", "tak", "jasne", "так", "звісно", "добре", "כן", "בטח",
    "ha", "xa", "mayli", "ဟုတ်ကဲ့", "ဟုတ်", "bəli", "hə", "ඔව්", "හරි", "иә", "ия", "ແມ່ນ", "ເຈົ້າ", "ооба", "макул",
  ],
  no: ["না", "نہیں", "نه", "خیر", "hapana", "không", "a'a", "ba", "ไม่", "ไม่ใช่", "nie", "ні", "לא", "yo'q", "yoq", "yo‘q", "မဟုတ်", "xeyr", "yox", "නැහැ", "නෑ", "жоқ", "ບໍ່", "жок"],
}

const SKIP_NAME = /^(?:skip|later|not now|pass|no thanks|no thank you|rather not|i'?d rather not|prefer not|nope|nah|never mind)\b/i

const bareReply = (text: string) => text.trim().toLowerCase().replace(/[\s.!。！,，、]+$/u, "").replace(/^[\s¡¿]+/u, "")

/** A reply to Ask AI's own question: its chip's words, a yes or a no in any of the app's languages, else none. */
export function offerReply(text: string, chip?: string): "confirm" | "cancel" | null {
  const said = bareReply(text)
  if (chip && said === bareReply(chip)) return "confirm"
  const read = yesNoAnyLanguage(text)
  if (read) return read
  if (OFFER_REPLIES.yes.includes(said)) return "confirm"
  if (OFFER_REPLIES.no.includes(said)) return "cancel"
  const tokens = said.split(/[\s,，、]+/u).filter(Boolean)
  const first = tokens[0] ?? ""
  const words = said.split(/\s+/).length
  if (words <= 4) {
    if (OFFER_REPLIES.yes.includes(first)) return "confirm"
    if (OFFER_REPLIES.no.includes(first)) return "cancel"
  }
  const opens = OFFER_REPLIES.yes.includes(first) || OFFER_REPLIES.no.includes(first) ? (OFFER_REPLIES.yes.includes(first) ? "confirm" : "cancel") : yesNoAnyLanguage(first)
  // A longer yes that names the offered language, as spoken replies are: "Oui, passe l'application en français".
  const language = chip ? bareReply(chip).split(/[\s,，、]+/u).filter(Boolean).at(-1) : undefined
  if (opens === "confirm" && language && tokens.length > 1 && words <= 10 && tokens.includes(language)) return "confirm"
  // A short no that asks nothing else: "Non merci, je préfère garder l'anglais".
  if (opens === "cancel" && chip && words <= 8 && !/[?？؟]/u.test(said)) return "cancel"
  return null
}

/** What a name reply reads as, "my name is Tomas", "je m'appelle Marie", "私は太郎です", or the name alone. */
const NAME_PHRASES: RegExp[] = [
  /\b(?:my name is|my name's|name's|i'm|i am|call me|it's|this is|they call me)\s+(.+)$/iu,
  /\b(?:je m'appelle|je m’appelle|mon nom est|mon prénom est|appelle-moi|appelez-moi|moi c'est|c'est)\s+(.+)$/iu,
  /\b(?:me llamo|mi nombre es|soy|llámame|llamame)\s+(.+)$/iu,
  /\b(?:meu nome é|me chamo|eu sou o|eu sou a|eu sou|pode me chamar de)\s+(.+)$/iu,
  /\b(?:ich heiße|ich heisse|mein name ist|nenn mich|ich bin)\s+(.+)$/iu,
  /\b(?:mi chiamo|il mio nome è|chiamami)\s+(.+)$/iu,
  /\b(?:ik heet|mijn naam is|noem me|ik ben)\s+(.+)$/iu,
  /\b(?:nama saya|panggil saya|nama aku)\s+(.+)$/iu,
  /\b(?:benim adım|adım|bana)\s+(.+?)(?:\s+de)?$/iu,
  /\b(?:mam na imię|nazywam się|jestem)\s+(.+)$/iu,
  /(?:меня зовут|мене звати|моё имя|мое имя|менің атым|менин атым)\s+(.+)$/iu,
  /\b(?:jina langu ni|naitwa|ninaitwa)\s+(.+)$/iu,
  /\b(?:tôi tên là|tên tôi là|tôi là)\s+(.+)$/iu,
  /\b(?:mənim adım|adım)\s+(.+)$/iu,
  /\b(?:mening ismim|ismim|mening otim)\s+(.+)$/iu,
  /(?:اسمي|اسم من|میرا نام)\s+(.+?)(?:\s+(?:است|ہے))?$/u,
  /(?:मेरा नाम)\s+(.+?)(?:\s+है)?$/u,
  /(?:קוראים לי|השם שלי)\s+(.+)$/u,
  /(?:私の名前は|僕の名前は|わたしの名前は|名前は)\s*(.+?)(?:です|だ)?$/u,
  /^(?:私は|僕は|わたしは)?\s*(.+?)(?:です|と申します|といいます)$/u,
  /(?:제 이름은|내 이름은|저는)\s*(.+?)(?:입니다|이에요|예요|야|이야)?$/u,
  /^(.+?)(?:입니다|이에요|예요)$/u,
  /(?:我叫|我的名字是|叫我)\s*(.+)$/u,
]

const NOT_A_NAME = new Set(
  "hi hello hey thanks thank ok okay yes no sure what why how when where who which later skip nothing none nope nah maybe idk help please sorry good great fine cool bonjour hola merci gracias danke oui non sí ja nein".split(" "),
)

/** A name as the profile keeps it (wallet/profiles savePreferences: trimmed, ten characters at most), first letters capital. */
export function profileName(raw: string): string {
  const name = raw
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word.charAt(0).toLocaleUpperCase() + word.slice(1))
    .join(" ")
  return name.trim().slice(0, 10).trim()
}

/** The name a reply gives, when it gives one: never a question, a yes or no, or a word such as "later". */
export function nameFromReply(text: string): string | undefined {
  const said = text.trim().replace(/[\s.!。！]+$/u, "")
  if (!said || /[?？؟]/u.test(said) || said.length > 60 || /\d|@|https?:/i.test(said)) return undefined
  if (offerReply(said) || SKIP_NAME.test(said)) return undefined
  const phrased = NAME_PHRASES.map((pattern) => pattern.exec(said)?.[1]).find(Boolean)
  const candidate = (phrased ?? said).split(/[,，、;]|\s+(?:and|et|y|und|e|en|и|и)\s+/u)[0]!.trim().replace(/^["'“]|["'”]$/g, "")
  const words = candidate.split(/\s+/).filter(Boolean)
  if (!words.length || words.length > (phrased ? 3 : 2)) return undefined
  if (!words.every((word) => /^[\p{L}\p{M}][\p{L}\p{M}'’-]*$/u.test(word))) return undefined
  if (words.some((word) => NOT_A_NAME.has(word.toLowerCase()) || ASK_AI_PRICE_SYMBOLS.has(word.toLowerCase()))) return undefined
  // A name on its own is no question Ask AI answers: "GHO APY" or "show positions" asks something else.
  if (!phrased && routeAskAITurn(said).intent !== "unsupported") return undefined
  const name = profileName(candidate)
  return name || undefined
}

/** Saved with an answer: what it offered or settled, for the next message to read and the app to apply. */
export type PersonalParts = {
  /** Switching the app to this language (and currency) was offered; `chip` is the yes the answer's follow-up holds. */
  languageOffer?: { language: AppLanguage; currency?: string; chip?: string }
  /** They said no: this chat offers no other language. */
  languageDeclined?: true
  /** They said yes: the app switches to these, as its globe panel does. */
  languageSwitch?: { language: AppLanguage; currency?: string; at: number }
  /** Ask AI asked their name. */
  nameAsk?: true
  /** The name they gave, for the app to save through the profile's own save. */
  nameSave?: { name: string; at: number }
  /** They would rather not give one. */
  nameDeclined?: true
}

export type Asker = { language?: string; currency?: string; region?: string; named?: boolean }

/** What the tab says of the person: its language, currency and browser region, and whether a name is set. */
export const askerValidator = v.object({
  language: v.optional(v.string()),
  currency: v.optional(v.string()),
  region: v.optional(v.string()),
  named: v.optional(v.boolean()),
})

/** The asker as kept on the turn: known codes only, short strings. */
export function cleanAsker(asker: Asker | undefined): Asker | undefined {
  if (!asker) return undefined
  const region = asker.region?.slice(0, 35)
  const kept: Asker = {
    ...(isAppLanguage(asker.language) ? { language: asker.language } : {}),
    ...(asker.currency && APP_CURRENCIES.has(asker.currency) ? { currency: asker.currency } : {}),
    ...(region && /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/.test(region) ? { region } : {}),
    ...(typeof asker.named === "boolean" ? { named: asker.named } : {}),
  }
  return Object.keys(kept).length ? kept : undefined
}

const languageCode = v.union(...(Object.keys(APP_LANGUAGES) as AppLanguage[]).map((code) => v.literal(code)))

export const personalPartsValidator = v.object({
  languageOffer: v.optional(v.object({ language: languageCode, currency: v.optional(v.string()), chip: v.optional(v.string()) })),
  languageDeclined: v.optional(v.literal(true)),
  languageSwitch: v.optional(v.object({ language: languageCode, currency: v.optional(v.string()), at: v.number() })),
  nameAsk: v.optional(v.literal(true)),
  nameSave: v.optional(v.object({ name: v.string(), at: v.number() })),
  nameDeclined: v.optional(v.literal(true)),
})

export type PersonalState = {
  asker?: Asker
  /** The person can keep a name here: a Sandbox tab, or a signed-in wallet. */
  canSaveName: boolean
  /** A name is set (the wallet's profile, or the Sandbox's, as the tab says). */
  named: boolean
  /** They said no to giving a name, in any chat. */
  nameDeclined: boolean
  /** The languages this chat has offered. */
  offered: readonly string[]
  /** They said no to an offer in this chat. */
  languageDeclined: boolean
  /** This chat has asked their name. */
  nameAsked: boolean
  /** The last answer's own parts. */
  last?: PersonalParts
  /** Their messages in this chat, this one included. */
  messages: number
}

export type PersonalPlan = {
  /** The message answers Ask AI's own question: it is answered without tools. */
  reply: boolean
  parts: PersonalParts
  note?: string
  /** Kept only when no action card shows under the answer. */
  offer?: true
}

/** What this message settles or starts: a reply to an offer or a name ask, else an offer to switch, else a name ask. */
export function personalPlan(prompt: string, state: PersonalState, now: number): PersonalPlan {
  const offer = state.last?.languageOffer
  if (offer) {
    const reply = offerReply(prompt, offer.chip)
    if (reply === "confirm")
      return { reply: true, parts: { languageSwitch: { language: offer.language, ...(offer.currency ? { currency: offer.currency } : {}), at: now } }, note: switchNote(offer.language, offer.currency) }
    if (reply === "cancel") return { reply: true, parts: { languageDeclined: true }, note: KEEP_LANGUAGE_NOTE }
  }
  if (state.last?.nameAsk) {
    if (SKIP_NAME.test(prompt.trim()) || offerReply(prompt) === "cancel") return { reply: true, parts: { nameDeclined: true }, note: NAME_DECLINED_NOTE }
    const name = nameFromReply(prompt)
    if (name) return { reply: true, parts: { nameSave: { name, at: now } }, note: nameSavedNote(name) }
  }
  const language = detectAppLanguage(prompt)
  const shown = state.asker?.language
  if (language && isAppLanguage(shown) && language !== shown && !state.languageDeclined && !state.offered.includes(language)) {
    const currency = currencyForLanguage(language, state.asker ?? {})
    return { reply: false, offer: true, parts: { languageOffer: { language, ...(currency ? { currency } : {}) } }, note: offerNote(language, shown, currency) }
  }
  if (state.canSaveName && !state.named && !state.nameDeclined && !state.nameAsked && state.messages >= 2)
    return { reply: false, offer: true, parts: { nameAsk: true }, note: NAME_ASK_NOTE }
  return { reply: false, parts: {} }
}

export function offerNote(language: AppLanguage, shown: AppLanguage, currency?: string): string {
  const name = languageName(language)
  const also = currency ? ` with amounts in ${currency}` : ""
  return `PERSONAL: They use ${name}, and Avana is set to ${languageName(shown)}. After the answer, add one short, warm line in ${name}: you see they're using ${name} (typed or spoken: never say "writing" or "speaking"); would they like you to switch Avana to ${name}${also}, so its tables and cards show that way too? Then end the reply with one follow-up line, the only one: "→ " and a short yes in ${name} (as "Yes, switch to ${name}" reads in ${name}).`
}

export function switchNote(language: AppLanguage, currency?: string): string {
  const name = languageName(language)
  return `PERSONAL: They said yes to switching Avana to ${name}${currency ? ` with amounts in ${currency}` : ""}, and the app switches as this reply shows. Write one short, warm sentence in ${name}: Avana now shows in ${name}${currency ? `, amounts in ${currency}` : ""}, the tables and cards above too. Nothing else, and no follow-up line.`
}

export const KEEP_LANGUAGE_NOTE =
  "PERSONAL: They said no to switching Avana's language. Say in a few friendly words, in the language they wrote in, that it stays as it is. Nothing else, and no follow-up line."

export const NAME_ASK_NOTE =
  "PERSONAL: After the answer, add one short, friendly line in the user's language: you'd like to make this personal, so what's their name, for you to set it up? No follow-up line after it."

export function nameSavedNote(name: string): string {
  return `PERSONAL: Their name is ${name}, and it is saved now: Avana greets them with it. Thank them by name in one short, warm sentence in the language they wrote in. Nothing else, and no follow-up line.`
}

export const NAME_DECLINED_NOTE =
  "PERSONAL: They'd rather not give a name. Say in a few friendly words, in the language they wrote in, that's no problem. Nothing else, and no follow-up line."

const FOLLOW_UP_LINE = /(?:\n|(?<=[.!?。！？)*])[ \t]*)[ \t]*(?:→|->)[ \t]*([^\n]*)\s*$/

/** The answer's follow-up chip, as the page reads it (webapp `splitAskAIFollowUp`). */
export function followUpChip(text: string): string | undefined {
  const chip = (FOLLOW_UP_LINE.exec(`\n${text}`)?.[1] ?? "").replace(/^["“]|["”]$/g, "").trim()
  return chip && chip.length <= 120 ? chip : undefined
}

/** The parts saved with the answer: an offer or ask is dropped when an action card shows (a yes there runs the card). */
export function savedPersonalParts(plan: PersonalPlan, answer: string, cardShown: boolean): PersonalParts | undefined {
  if (plan.offer && cardShown) return undefined
  const parts = plan.parts.languageOffer ? { ...plan.parts, languageOffer: { ...plan.parts.languageOffer, ...(followUpChip(answer) ? { chip: followUpChip(answer) } : {}) } } : plan.parts
  return Object.keys(parts).length ? parts : undefined
}
