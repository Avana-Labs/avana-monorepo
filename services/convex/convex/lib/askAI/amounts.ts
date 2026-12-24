// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
/**
 * The figures of a request, written the one way the request readers parse: "1500.5". People write "1,5 ETH",
 * "10.000 USDC", "10 000", "1万" and "10 mil"; read as English, "1,5 ETH" filled a card with 15 ETH and "10.000" with
 * 10 (24 Dec voice run). A figure that can be read two ways a thousand times apart is not guessed: it is left out, and
 * the card asks for the amount.
 */

/** Arabic-Indic, Persian, Devanagari and full-width digits as plain ones. */
const DIGIT_ZEROS = [0x0660, 0x06f0, 0x0966, 0xff10]
function plainDigits(text: string): string {
  return text
    .replace(/[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\uff10-\uff19]/g, (digit) => {
      const code = digit.charCodeAt(0)
      const zero = DIGIT_ZEROS.find((start) => code >= start && code <= start + 9)!
      return String(code - zero)
    })
    .replace(/(\d)\u066b(?=\d)/g, "$1.")
    .replace(/(\d)\u066c(?=\d)/g, "$1,")
}

/**
 * Words and letters only a language with a decimal comma has: the action verbs of the app's languages, their "please"
 * and "I want", and accented letters. One of them settles it, whatever English word stands beside ("Stake 2.500 GHO bitte").
 */
const DECIMAL_COMMA =
  /[а-яёğışçäöüßãõñéèêëàâîïôûùœáíóú¿¡]|(?<!\p{L})(?:deposit(?:a|ar|e|en|o)|ingres\p{L}*|aport\p{L}*|retir(?:a|ar|er|e|ez|o)|saca|sacar|saque|sacas|pide|pedir|pido|toma|tomar|presta\p{L}*|prete\p{L}*|emprunt\p{L}*|emprest\p{L}*|devuelv\p{L}*|devolver|devolv\p{L}*|paga|pagar|pago|rembours\p{L}*|reembols\p{L}*|cambi(?:a|ar|o)|intercambi\p{L}*|convert(?:ir|er|e|ie|o)|convierte|compr(?:a|ar|o)|vend(?:e|er|o|re|ez)|achet\p{L}*|vers(?:er|ez)|troc(?:a|ar)|echange\p{L}*|apalanc\p{L}*|alavanc\p{L}*|einzahl\p{L}*|abheb\p{L}*|auszahl\p{L}*|hinterleg\p{L}*|anleg\p{L}*|nehm\p{L}*|kauf\p{L}*|verkauf\p{L}*|umwandel\p{L}*|umtausch\p{L}*|wechsel\p{L}*|zahl\p{L}*|zurueck\p{L}*|leih\p{L}*|ausleih\p{L}*|tausch\p{L}*|hebe|heb|opnem\p{L}*|haal|halen|betaal\p{L}*|terugbetal\p{L}*|aflossen|verkoop|omwissel\p{L}*|inleg\p{L}*|stort\p{L}*|deponeer|leen|lenen|ruil\p{L}*|wissel\p{L}*|neem|yat[iı]r\p{L}*|yatir\p{L}*|setor\p{L}*|simpan|tarik|ambil|pinjam\p{L}*|bayar|lunasi|tukar\p{L}*|haz|faz|mets|mettre|coloc\p{L}*|poner|quiero|quero|veux|voudrais|puedes|puedo|pouvez|peux|m[oö]chte|moechte|bitte|alsjeblieft|graag|tolong|ingin|mau|stp|svp|gegen|tegen|contra|contre|dengan|untuk|avec|dans|saya|mijn|meine?[nmr]?)(?!\p{L})/iu
/** Little words those languages share with others ("en", "a", "con"): they settle it only with no English request beside them. */
const MAYBE_DECIMAL_COMMA =
  /(?<!\p{L})(?:mach|pon|bucle|en|em|in|sur|para|pour|voor|con|com|mit|met|mi|meu|mon|mein|di|ke|de|del|da|do|von|van|por|favor)(?!\p{L})/iu
const ENGLISH_REQUEST =
  /\b(?:deposit|supply|lend|put|add|park|withdraw|take|borrow|draw|repay|pay|clear|settle|swap|trade|convert|exchange|sell|buy|stake|unstake|loop|pledge|leverage|deleverage|with|using|the|my|against|from|into|of|for|and|at)\b/i

function writesDecimalComma(text: string): boolean {
  return DECIMAL_COMMA.test(text) || (MAYBE_DECIMAL_COMMA.test(text) && !ENGLISH_REQUEST.test(text))
}

/** "10 mil", "10 Tausend", "10 тыс", "10 ألف": a thousand and a million in the app's languages. Not English "mil". */
const FOREIGN_SCALES: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:mil|mille|tausend|tsd|duizend|bin|ribu|rb|тысяч\p{L}*|тыс|к|ألف|آلاف|الف|हज़ार|हजार)(?!\p{L})\.?/iu, 1_000],
  [/^लाख(?!\p{L})/iu, 100_000],
  [/^(?:करोड़|करोड़|करोड)(?!\p{L})/iu, 10_000_000],
  [/^(?:mill[oó]n(?:es)?|milh(?:ão|ao|ões|oes)|millions?|million(?:en)?|mio|miljoen|milyon|juta|jt|миллион\p{L}*|млн|مليون|ملايين|मिलियन)(?!\p{L})\.?/iu, 1_000_000],
]
const SCALES: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:thousand|grand)\b/i, 1_000],
  [/^lakhs?\b/i, 100_000],
  [/^crores?\b/i, 10_000_000],
  [/^(?:million|mm)\b/i, 1_000_000],
  [/^k(?![a-z])/i, 1_000],
  [/^m(?![a-z])/i, 1_000_000],
]
const HAN_SCALES: Record<string, number> = { 十: 10, 십: 10, 百: 100, 백: 100, 千: 1_000, 천: 1_000, 万: 10_000, 萬: 10_000, 만: 10_000, 億: 100_000_000, 亿: 100_000_000, 억: 100_000_000 }

/** "2百万" is 200 × 10,000, "1万5千" 1 × 10,000 + 5 × 1,000: a small unit counts inside the 万 or 億 after it. */
function hanFigure(first: number, units: string): number {
  let total = 0
  let section = 0
  let current: number | null = first
  for (const [, unit, next] of units.matchAll(/([十십百백千천万萬만億亿억])(\d+)?/gu)) {
    const by = HAN_SCALES[unit!]!
    if (by < 10_000) section += (current ?? 1) * by
    else {
      total += (section + (current ?? 0)) * by
      section = 0
    }
    current = next ? Number(next) : null
  }
  // "1万5" is 15,000 as people say it: a lone last digit counts in the unit below.
  const lastUnit = HAN_SCALES[/([十십百백千천万萬만億亿억])\d$/u.exec(units)?.[1] ?? ""]
  return total + section + (current ?? 0) * (lastUnit && lastUnit > 10 ? lastUnit / 10 : 1)
}

/** "三千USDC", "백만 USDC": a figure in words right before its token, as digits and units ("3千"). */
const HAN_DIGITS: Record<string, string> = { 一: "1", 二: "2", 两: "2", 兩: "2", 三: "3", 四: "4", 五: "5", 六: "6", 七: "7", 八: "8", 九: "9", 일: "1", 이: "2", 삼: "3", 사: "4", 오: "5", 육: "6", 칠: "7", 팔: "8", 구: "9" }
const HAN_FIGURE = new RegExp(`(?<![\\d十십百백千천万萬만億亿억]\\s*)((?:[一二两兩三四五六七八九일이삼사오육칠팔구]?[十십百백千천万萬만億亿억])+[一二三四五六七八九]?)(?=\\s*(?:usdc|usdt|gho|dai|usds|eurc|crvusd|w?eth|w?btc|cbbtc|aave|link|crv|美元|美金|달러|ドル))`, "giu")
const hanDigits = (figure: string) => {
  const digits = figure.replace(/[一二两兩三四五六七八九일이삼사오육칠팔구]/gu, (word) => HAN_DIGITS[word]!)
  return /^\d/.test(digits) ? digits : `1${digits}`
}

/**
 * Before a figure: not inside a word or a name ("v3", "0x4a3f"). Chinese, Japanese and Korean put no space there, so a
 * letter of theirs is not one ("存入1万USDC" opened a card for 1 USDC, 24 Dec recheck).
 */
const NOT_IN_WORD = "(?<![\\p{Script=Latin}\\p{Script=Cyrillic}\\p{Script=Arabic}\\p{Script=Devanagari}\\d.,"

/** Tokens nobody writes to a thousandth: "2.500 USDC" is 2,500 to some and 2.5 to others. */
const DOLLAR_TOKEN_NEXT = /^\s*(?:(?:de|of|von|van)\s+)?(?:usdc|usdt|gho|dai|usds|usde|usdg|eurc|crvusd|frxusd|rlusd|usd|dollars?)(?![a-z])/i

/** "USDC 1.500 einzahlen": the only token named is a dollar one, wherever it stands. */
const ANY_DOLLAR_TOKEN = /(?<![a-z])(?:usdc|usdt|gho|dai|usds|eurc|crvusd)(?![a-z])/i
const OTHER_TOKEN = /(?<![a-z])(?:w?eth|w?btc|cbbtc|cbeth|reth|w?steth|weeth|aave|link|crv|uni|sol|arb|op|ldo|bal|pepe)(?![a-z])/i

/** A written figure as a number; null when it can be read two ways ("1,234 ETH" in German is 1.234). */
function figureOf(raw: string, comma: boolean, dollars: boolean): number | null {
  const dots = raw.split(".").length - 1
  const commas = raw.split(",").length - 1
  if (dots && commas) {
    const decimal = raw.lastIndexOf(".") > raw.lastIndexOf(",") ? "." : ","
    const [whole, fraction] = [raw.slice(0, raw.lastIndexOf(decimal)), raw.slice(raw.lastIndexOf(decimal) + 1)]
    return Number(`${whole.replace(/[.,]/g, "")}.${fraction}`)
  }
  if (!dots && !commas) return Number(raw)
  const separator = dots ? "." : ","
  const parts = raw.split(separator)
  const grouped = parts[0]!.length <= 3 && !/^0/.test(parts[0]!) && parts.slice(1).every((part) => part.length === 3)
  // "1,00,000": Indian grouping.
  if (parts.length > 2) return grouped || /^\d{1,2}(?:,\d{2})+,\d{3}$/.test(raw) ? Number(parts.join("")) : null
  if (!grouped) return Number(parts.join("."))
  if (separator === ",") return comma ? null : Number(parts.join(""))
  // "10.000": ten thousand dollars where a comma is the decimal; "1.234 ETH" there is 1,234 to some and, as wallets
  // write it, 1.234 to others. In English nobody writes ten, or two and a half dollars, that
  // way, so it is not guessed; "1.234 ETH" is a plain decimal.
  if (comma) return dollars ? Number(parts.join("")) : null
  return dollars || parts[1]!.endsWith("0") ? null : Number(raw)
}

const plain = (value: number) => (Number.isFinite(value) ? String(Number(value.toFixed(12))) : "")

/**
 * The text with every figure written plainly, and whether one was left out because it can be read two ways. `text` is
 * for the request readers only: the model always gets the asker's own words.
 */
export function withPlainAmounts(prompt: string): { text: string; unclear: boolean } {
  let unclear = false
  const comma = writesDecimalComma(prompt)
  const dollarsOnly = ANY_DOLLAR_TOKEN.test(prompt) && !OTHER_TOKEN.test(prompt)
  const source = plainDigits(prompt)
    .replace(HAN_FIGURE, hanDigits)
    // ".5 ETH", "100USDC".
    .replace(new RegExp(`${NOT_IN_WORD}])\\.(?=\\d)`, "gu"), "0.")
    .replace(/(\d[km]?)(?=(?:usdc|usdt|gho|dai|usds|eurc|usde|usdg|w?eth|w?btc|cbbtc|cbeth|reth|w?steth|weeth|aave|link|crvusd|frxusd|rlusd)(?![\p{L}\d]))/giu, "$1 ")
    // "10 000", with a plain, no-break or thin space.
    .replace(new RegExp(`${NOT_IN_WORD}])(\\d{1,3})((?:[ \\u00a0\\u2009\\u202f]\\d{3})+)(?!\\d)`, "gu"), (_match, first: string, rest: string) => first + rest.replace(/\D/g, ""))
    // "1'500", as the Swiss write it.
    .replace(/(?<=\d)['\u2019](?=\d{3}(?!\d))/g, "")
    // A full-width comma or stop between digits.
    .replace(/(\d)[，](?=\d)/g, "$1,")
    .replace(/(\d)[．](?=\d)/g, "$1.")
  // A figure inside a word or a name ("v3", "0x4a3f", "80/20") is not an amount.
  const text = source.replace(new RegExp(`${NOT_IN_WORD}/])(\\$?)(\\d+(?:[.,]\\d+)*)((?:\\s*[十십百백千천万萬만億亿억](?:\\d+)?)*)`, "gu"), (match, dollar: string, raw: string, han: string, offset: number) => {
    const value = figureOf(raw, comma, dollar === "$" || dollarsOnly || DOLLAR_TOKEN_NEXT.test(source.slice(offset + match.length)))
    if (value === null) {
      unclear = true
      return ""
    }
    const after = source.slice(offset + match.length)
    if (han) return `${dollar}${plain(hanFigure(value, han))}${/^[a-z]/i.test(after) ? " " : ""}`
    if (/^\/\d/.test(after)) return match
    return `${dollar}${plain(value)}`
  })
  const foreign = comma || /[\u0400-\u04ff\u0600-\u06ff\u0900-\u097f]/.test(prompt)
  const scaled = text.replace(new RegExp(`${NOT_IN_WORD}])(\\$?)(\\d+(?:\\.\\d+)?)(\\s*)([\\p{L}\\p{M}]+\\.?)`, "gu"), (match, dollar: string, figure: string, gap: string, word: string, offset: number) => {
    for (const [scale, by] of [...SCALES, ...(foreign ? FOREIGN_SCALES : [])]) {
      const hit = scale.exec(word)
      // "5 k" is a scale only before a token ("5 k USDC"), "5 M" the same in capitals; "5k" and "5 thousand" always are.
      if (!hit || (gap && /^[km]$/i.test(hit[0]) && (hit[0] === "m" || !/^\s+[A-Za-z]{2,}/.test(text.slice(offset + match.length))))) continue
      return `${dollar}${plain(Number(figure) * by)}${word.slice(hit[0].length) ? ` ${word.slice(hit[0].length)}` : ""}`
    }
    return match
  })
  return { text: scaled.replace(/ {2,}/g, " ").trim(), unclear }
}
