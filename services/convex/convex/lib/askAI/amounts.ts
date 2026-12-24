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

/** Languages that write a decimal comma, by a word of a request or a letter of theirs ("deposita", "zahle", "внести"). */
const DECIMAL_COMMA =
  /[а-яёğışäöüßãõñ]|(?<!\p{L})(?:deposit(?:a|ar|e|en|o)|depós\p{L}*|dépos\p{L}*|retir(?:a|ar|er|e|ez)|saca|sacar|pide|pedir|toma|tomar|presta\p{L}*|pr[eê]te\p{L}*|emprunt\p{L}*|emprest\p{L}*|devuelve|devolver|devolve|paga|pagar|rembours\p{L}*|reembols\p{L}*|cambia\p{L}*|intercambia\p{L}*|troca\p{L}*|échange\p{L}*|zahl\p{L}*|leih\p{L}*|tausch\p{L}*|hebe|stort\p{L}*|leen|lenen|ruil|wissel|neem|yatır\p{L}*|setor|simpan|tarik|pinjam\p{L}*|bayar|tukar|haz|faz|faça|mach|mets|mettre|coloca\p{L}*|pon|poner|bucle|en|em|in|sur|contra|contre|gegen|tegen|para|pour|für|voor|untuk|con|com|avec|mit|met|dengan|mi|meu|mon|mein\p{L}*|mijn|saya|di|ke|de|del|da|do|von|van)(?!\p{L})/iu
/** English words that are also in the list above ("in Earn") are not enough on their own. */
const ENGLISH_REQUEST =
  /\b(?:deposit|supply|lend|put|add|park|withdraw|take|borrow|draw|repay|pay|clear|settle|swap|trade|convert|exchange|sell|buy|stake|unstake|loop|pledge|leverage|deleverage|with|using|the|my|against|from|into|of|for|and|at)\b/i

function writesDecimalComma(text: string): boolean {
  return DECIMAL_COMMA.test(text) && !ENGLISH_REQUEST.test(text)
}

/** "10 mil", "10 Tausend", "10 тыс", "10 ألف": a thousand and a million in the app's languages. Not English "mil". */
const FOREIGN_SCALES: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:mil|mille|tausend|tsd|duizend|bin|ribu|rb|тысяч\p{L}*|тыс|ألف|آلاف|الف|हज़ार|हजार)(?!\p{L})\.?/iu, 1_000],
  [/^(?:लाख)(?!\p{L})/iu, 100_000],
  [/^(?:mill[oó]n(?:es)?|milh(?:ão|ao|ões|oes)|millions?|million(?:en)?|mio|miljoen|milyon|juta|миллион\p{L}*|млн|مليون|ملايين|मिलियन)(?!\p{L})\.?/iu, 1_000_000],
]
const SCALES: ReadonlyArray<readonly [RegExp, number]> = [
  [/^(?:thousand|grand)\b/i, 1_000],
  [/^(?:million|mm)\b/i, 1_000_000],
  [/^k(?![a-z])/i, 1_000],
  [/^m(?![a-z])/i, 1_000_000],
]
const HAN_SCALES: Record<string, number> = { 百: 100, 千: 1_000, 천: 1_000, 万: 10_000, 萬: 10_000, 만: 10_000, 億: 100_000_000, 亿: 100_000_000, 억: 100_000_000 }

/** A written figure as a number; null when it can be read two ways ("1,234 ETH" in German is 1.234). */
function figureOf(raw: string, comma: boolean): number | null {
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
  if (parts.length > 2) return grouped ? Number(parts.join("")) : null
  if (!grouped) return Number(parts.join("."))
  if (separator === ",") return comma ? null : Number(parts.join(""))
  // "10.000": ten thousand where a comma is the decimal; in English nobody writes ten that way, so it is not guessed.
  return comma ? Number(parts.join("")) : parts[1] === "000" ? null : Number(raw)
}

const plain = (value: number) => (Number.isFinite(value) ? String(Number(value.toFixed(12))) : "")

/**
 * The text with every figure written plainly, and whether one was left out because it can be read two ways. `text` is
 * for the request readers only: the model always gets the asker's own words.
 */
export function withPlainAmounts(prompt: string): { text: string; unclear: boolean } {
  let unclear = false
  const comma = writesDecimalComma(prompt)
  const source = plainDigits(prompt)
    // "10 000", with a plain, no-break or thin space.
    .replace(/(?<![\d.,])(\d{1,3})((?:[ \u00a0\u2009\u202f]\d{3})+)(?![\d])/g, (_match, first: string, rest: string) => first + rest.replace(/\D/g, ""))
    // A full-width comma or stop between digits.
    .replace(/(\d)[，](?=\d)/g, "$1,")
    .replace(/(\d)[．](?=\d)/g, "$1.")
  // A figure inside a word or a name ("v3", "0x4a3f", "80/20") is not an amount.
  const text = source.replace(/(?<![\p{L}\d.,/])(\$?)(\d+(?:[.,]\d+)*)((?:\s*[百千천万萬만億亿억](?:\d+)?)*)/gu, (match, dollar: string, raw: string, han: string, offset: number) => {
    const value = figureOf(raw, comma)
    if (value === null) {
      unclear = true
      return ""
    }
    if (han) {
      // "1万5千" is 1×10,000 + 5×1,000.
      let total = 0
      let current = value
      for (const [, scale, next] of han.matchAll(/([百千천万萬만億亿억])(\d+)?/gu)) {
        total += current * HAN_SCALES[scale!]!
        current = next ? Number(next) : 0
      }
      return `${dollar}${plain(total + current)}`
    }
    const after = source.slice(offset + match.length)
    if (/^\/\d/.test(after)) return match
    return `${dollar}${plain(value)}`
  })
  const foreign = comma || /[\u0400-\u04ff\u0600-\u06ff\u0900-\u097f]/.test(prompt)
  const scaled = text.replace(/(?<![\p{L}\d.])(\$?)(\d+(?:\.\d+)?)(\s*)([\p{L}\p{M}]+\.?)/gu, (match, dollar: string, figure: string, gap: string, word: string) => {
    for (const [scale, by] of [...SCALES, ...(foreign ? FOREIGN_SCALES : [])]) {
      const hit = scale.exec(word)
      // "5 m" or "5 k" apart from the figure is not a scale; "5k" and "5 thousand" are.
      if (!hit || (gap && /^[km]$/i.test(hit[0]))) continue
      return `${dollar}${plain(Number(figure) * by)}${word.slice(hit[0].length) ? ` ${word.slice(hit[0].length)}` : ""}`
    }
    return match
  })
  return { text: scaled.replace(/ {2,}/g, " ").trim(), unclear }
}
