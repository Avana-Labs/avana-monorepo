import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { localeSeparators } from "@/app/lib/currency/locale-digits"

const DECIMAL_INPUT_PATTERN =/^(?:\d+(?:\.\d*)?|\.\d+)$/

// Cap the accepted magnitude far below 1e21, the point where Number.toFixed
// switches to exponential notation ("1e+30") that downstream fixed-point
// parsing rejects and throws on. Any amount past this is treated as invalid
// rather than crashing the preview.
const MAX_ACTION_AMOUNT = 1e15

const SPACE_CHAR = /[\s\u00a0\u202f]/
const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9"
const isSeparator = (char: string | undefined) => char === "." || char === ","

/** Digits and at most one ".", cut at the first character that is neither ("12a3" → "12", "1.2.3" → "1.2"). */
function plainDecimal(value: string): string {
  let result = ""
  let hasSeparator = false
  for (const char of value) {
    if (isDigit(char)) {
      result += char
    } else if (char === ".") {
      if (hasSeparator) break
      result += "."
      hasSeparator = true
    } else {
      break
    }
  }
  return result
}

/**
 * The start of a text that can be a number: digits, "." and ",", and a space or an apostrophe between two digits (the
 * French "1 234", the Swiss "1'234": thousands marks, dropped). It ends at anything else ("1e9" → "1", "-5" → "").
 */
function leadingNumberText(value: string): string {
  const text = value.trim()
  let result = ""
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!
    if (isDigit(char) || isSeparator(char)) {
      result += char
    } else if ((SPACE_CHAR.test(char) || char === "'" || char === "\u2019") && isDigit(result.at(-1)) && isDigit(text[index + 1])) {
      continue
    } else {
      break
    }
  }
  return result
}

/** Whole-number groups as a thousands separator writes them: "1", "234", "567" (and India's "1", "23", "456"). */
function areThousandsGroups(groups: string[]): boolean {
  if (groups.length < 2) return false
  return (
    /^[1-9]\d{0,2}$/.test(groups[0]!) &&
    groups.slice(1, -1).every((group) => /^\d{2,3}$/.test(group)) &&
    /^\d{3}$/.test(groups.at(-1)!)
  )
}

/**
 * An amount as a person wrote it, whole (typed into a plain field, or pasted), as a plain decimal ("1234.5"). Nothing
 * is rewritten silently into a bigger number (23 Dec review: a pasted "0.125" became 125 in Spanish, "1,000.50"
 * became 1 in English):
 * - "." and "," together: the one written last is the decimal, the other marks thousands ("1,000.50" and "1.000,50"
 *   are both 1000.50);
 * - one of them, several times: thousands marks when the groups are groups of three ("1,234,567"); a second one typed
 *   right after a group of three makes the first a thousands mark ("1.000." → "1000."); otherwise the first is the
 *   decimal and the text ends at the second ("1.2.3" → "1.2");
 * - one of them, once: the decimal ("1.5", "1,5", "0.001", "0.125", "1234,56", ".5"). The one case with two readings
 *   is one to three digits, the separator, exactly three digits ("1.234"): it is read as a decimal (a wallet or an
 *   explorer writes 1.234 ETH that way, and one thousand times too much is the costly mistake), except a comma where
 *   the comma is the language's thousands mark ("1,234" in English is 1234: nothing writes a decimal comma there).
 * Anything that is not part of a number ends the text ("12a3" → "12", "1e9" → "1", "-5" → ""). A trailing separator
 * is kept so typing stays fluid ("1." , "1,").
 */
export function sanitizeDecimalInput(value: string, locale: string = getActiveLocale()): string {
  const text = leadingNumberText(value)
  const dots = text.split(".").length - 1
  const commas = text.split(",").length - 1
  if (dots === 0 && commas === 0) return text
  // The old rule, for text no rule below reads: the first separator is the decimal, a second one ends the text.
  const firstIsDecimal = () => plainDecimal(text.replace(/,/g, "."))

  if (dots > 0 && commas > 0) {
    const decimal = text.lastIndexOf(".") > text.lastIndexOf(",") ? "." : ","
    const group = decimal === "." ? "," : "."
    const at = text.indexOf(decimal)
    const whole = text.slice(0, at)
    const fraction = text.slice(at + 1)
    if (at === text.lastIndexOf(decimal) && areThousandsGroups(whole.split(group))) {
      return `${whole.split(group).join("")}.${fraction}`
    }
    return firstIsDecimal()
  }

  const separator = dots > 0 ? "." : ","
  const parts = text.split(separator)
  if (parts.length > 2) {
    if (areThousandsGroups(parts)) return parts.join("")
    // "1.000." or "1,234,567.": a separator typed after a group of three; the ones before it were thousands marks.
    if (parts.at(-1) === "" && areThousandsGroups(parts.slice(0, -1))) {
      return `${parts.slice(0, -1).join("")}.`
    }
    return firstIsDecimal()
  }

  const [whole = "", fraction = ""] = parts
  const twoReadings = /^[1-9]\d{0,2}$/.test(whole) && /^\d{3}$/.test(fraction)
  if (twoReadings && separator === "," && localeSeparators(locale).group === ",") return `${whole}${fraction}`
  return `${whole}.${fraction}`
}

/** A typed amount, sanitized and cut to `maxDecimals` places: a token can't hold more ("0.1234…" past 18 on ETH). */
export function typedAmount(value: string, maxDecimals = 18, locale: string = getActiveLocale()): string {
  const clean = sanitizeDecimalInput(value, locale)
  const dot = clean.indexOf(".")
  return dot < 0 ? clean : clean.slice(0, dot + 1 + Math.max(0, maxDecimals))
}

/**
 * What the amount field keeps of an edit: at most `maxDecimals` places (a token can't hold more), and `previous` when
 * the edit goes past the largest amount a form reads. A longer number was still written in the field, but every figure
 * read it as no amount: "$0.00" under a quadrillion (24 Dec).
 */
export function boundedAmount(next: string, previous: string, maxDecimals = 18): string {
  const dot = next.indexOf(".")
  const cut = dot < 0 ? next : next.slice(0, dot + 1 + Math.max(0, maxDecimals))
  return Number(cut) > MAX_ACTION_AMOUNT ? previous : cut
}

/**
 * The amount field's text for a sanitized amount, in the viewer's digits as every figure beside it: the whole part
 * grouped ("22,232.5" in English, "22.232,5" in German, "22 232,5" in French, "1,23,456" in Hindi), the decimals
 * exactly as typed, a trailing separator kept.
 */
export function groupDecimalInput(value: string, locale: string = getActiveLocale()): string {
  if (!value) return ""
  // A figure that is already written out (a read-only "$1,234.00" or "1.234,56 GHO" from a formatter) stays as it is.
  if (!/^\d*\.?\d*$/.test(value)) return value
  const { decimal } = localeSeparators(locale)
  const [whole = "", ...rest] = value.split(".")
  // Leading zeros ("007") stay as typed; Intl would drop them.
  const grouped = /^[1-9]\d*$/.test(whole) ? new Intl.NumberFormat(locale, { useGrouping: true }).format(BigInt(whole)) : whole
  return rest.length > 0 ? `${grouped}${decimal}${rest.join("")}` : grouped
}

/**
 * A plain field's text (Swap's Sell and Buy) for a sanitized amount: the digits as typed, ungrouped, with the viewer's
 * decimal separator ("0,00001" in German beside the "0,02" it buys; 23 Dec review showed "0.00001"). typedAmount reads
 * it back: with no thousands marks in the field, its one separator is always the decimal.
 */
export function localizeDecimalInput(value: string, locale: string = getActiveLocale()): string {
  if (!value || !/^\d*\.?\d*$/.test(value)) return value
  const { decimal } = localeSeparators(locale)
  return decimal === "." ? value : value.replace(".", decimal)
}

/** Whether a character of the amount field is a thousands separator in the viewer's digits (the caret skips them). */
export function isAmountGroupChar(char: string | undefined, locale: string = getActiveLocale()): boolean {
  if (!char) return false
  const { group } = localeSeparators(locale)
  return char === group || (/\s|\u00a0|\u202f/.test(group) && /\s|\u00a0|\u202f/.test(char))
}

/** Where the caret or the selection sat in the field's text just before an edit (the input's `beforeinput`). */
export type AmountFieldSelection = { start: number; end: number }

/**
 * Reads the grouped field back into a plain amount ("22.232,5" in German → "22232.5") after an edit: `previous` is the
 * text the field showed, `next` the text after the edit, `selection` where the caret or the selection sat in
 * `previous` (the field passes it; without it the edit is worked out from the two texts).
 *
 * The text the edit left alone is the field's own writing, so its separators are known: its thousands marks are
 * dropped, its decimal is the decimal. Only what the person put in is interpreted:
 * - digits go where they were typed ("22.232" + "5" is 222325 in German);
 * - a "," or "." typed alone is the decimal key, whatever the keyboard ("1" + "," reads "1." in English, "1" + "."
 *   reads "1." in German); with a decimal already there it is ignored, unless it is typed at the end right after
 *   exactly three decimals: two separators cannot both be the decimal, so the first was a thousands mark
 *   ("1,000" + "." is "1000.", and "1,000.50" typed key by key is 1000.50 in every language);
 * - a whole value put in at once (a paste, a select-all and type) is read by sanitizeDecimalInput's rules, never by the
 *   field's grouping: "0.125" pasted in Spanish is 0.125, not 125 (23 Dec review).
 */
export function readGroupedDecimalInput(
  next: string,
  previous: string,
  locale: string = getActiveLocale(),
  selection?: AmountFieldSelection | null,
): string {
  const { decimal } = localeSeparators(locale)
  const DECIMAL = "\u0000"
  let prefixLength = -1
  let suffixLength = 0
  if (selection && selection.start >= 0 && selection.start <= selection.end && selection.end <= previous.length) {
    const before = previous.slice(0, selection.start)
    const after = previous.slice(selection.end)
    if (next.length >= before.length + after.length && next.startsWith(before) && next.endsWith(after)) {
      prefixLength = before.length
      suffixLength = after.length
    }
  }
  if (prefixLength < 0) {
    // No selection to go by (a deletion, a value set by a script): the edit is what differs between the two texts.
    prefixLength = 0
    while (prefixLength < previous.length && prefixLength < next.length && previous[prefixLength] === next[prefixLength]) {
      prefixLength += 1
    }
    const limit = Math.min(previous.length, next.length) - prefixLength
    while (suffixLength < limit && previous[previous.length - 1 - suffixLength] === next[next.length - 1 - suffixLength]) {
      suffixLength += 1
    }
    const removed = previous.length - prefixLength - suffixLength
    const added = next.length - prefixLength - suffixLength
    // Text replaced by other text with no selection known is a value set whole: the characters it happens to share
    // with the old text are not the field's own ("1.234" replaced by "1.5" in German is 1.5, not 15).
    if (removed > 0 && added > 0) return sanitizeDecimalInput(next, locale)
  }
  const inserted = next.slice(prefixLength, next.length - suffixLength)
  // A whole value: nothing of the field's own text is left around it.
  if (prefixLength === 0 && suffixLength === 0) return sanitizeDecimalInput(inserted, locale)

  const own = (text: string) =>
    [...text].map((char) => (isAmountGroupChar(char, locale) ? "" : char === decimal ? DECIMAL : char)).join("")
  const keptBefore = own(previous.slice(0, prefixLength))
  const keptAfter = own(previous.slice(previous.length - suffixLength))
  const separators = [...inserted].filter(isSeparator).length
  let middle: string
  if (separators === 0) {
    middle = inserted
  } else if ((keptBefore + keptAfter).includes(DECIMAL)) {
    if (inserted.length === 1 && suffixLength === 0) {
      const [whole = "", fraction = ""] = keptBefore.split(DECIMAL)
      if (/^[1-9]\d*$/.test(whole) && /^\d{3}$/.test(fraction)) return `${whole}${fraction}.`
    }
    middle = [...inserted].filter(isDigit).join("")
  } else if (inserted.length === 1) {
    middle = DECIMAL
  } else {
    middle = sanitizeDecimalInput(inserted, locale).replace(".", DECIMAL)
  }
  return plainDecimal(`${keptBefore}${middle}${keptAfter}`.replace(DECIMAL, "."))
}

// A non-negative decimal as String(number) or formatUnits writes it: "570.67", ".5", "5e-7", "1e+21".
const DECIMAL_TEXT_PATTERN = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,3}))?$/i

/**
 * The amount a Max button fills in: rounded DOWN to at most `maxDecimals` places (so it never exceeds the
 * balance it came from) with trailing zeros dropped. 19980.01998001998 → "19980.01998"; an 18-decimal unit
 * string ("19980.019980019980019980") → "19980.01998"; 570.67 at 2 decimals → "570.67"; 1.239 → "1.23".
 *
 * The floor cuts decimal digits; it never floors `value * 10 ** maxDecimals`, a float product that can land just
 * under a whole number (570.67 × 100 = 57066.99999999999) and lose a cent. A number is cut at the digits it prints
 * as (String(570.67) is "570.67", which parses back to the same number), so the fill never parses above it. A
 * decimal string (formatUnits) is cut exactly, to the last unit. Zero, a negative, or text that is not a decimal
 * fills "0".
 */
export function maxFillAmount(value: number | string, maxDecimals = 6): string {
  if (typeof value === "number" && (!Number.isFinite(value) || value <= 0)) return "0"
  const match = DECIMAL_TEXT_PATTERN.exec(typeof value === "number" ? String(value) : value.trim())
  if (!match) return "0"
  const [, whole = "", fraction = "", exponent = "0"] = match
  const digits = `${whole}${fraction}`
  if (!digits) return "0"
  // Where the decimal point sits in `digits` once the exponent moves it; zeros fill the gap on either side.
  const point = whole.length + Number(exponent)
  const padded = point < 1 ? `${"0".repeat(1 - point)}${digits}` : digits.padEnd(point, "0")
  const wholeEnd = Math.max(1, point)
  const wholeText = padded.slice(0, wholeEnd).replace(/^0+(?=\d)/, "")
  const kept = padded.slice(wholeEnd, wholeEnd + Math.max(0, maxDecimals)).replace(/0+$/, "")
  return kept ? `${wholeText}.${kept}` : wholeText
}

/**
 * A whole-token amount in base units, built from the digits the amount prints as and floored at the token's
 * `decimals`, so it is never above the amount. parseUnits(amount.toFixed(decimals)) reads the float's binary digits
 * instead: (0.1).toFixed(18) is "0.100000000000000006", 6 wei over 0.1. Zero, a negative or a non-number gives 0n.
 */
export function amountToUnits(amount: number | string, decimals: number): bigint {
  const places = Number.isInteger(decimals) && decimals > 0 ? decimals : 0
  const [whole = "0", fraction = ""] = maxFillAmount(amount, places).split(".")
  return BigInt(`${whole}${fraction.padEnd(places, "0")}`)
}

/**
 * The decimal places a token amount needs so one step of its last digit is worth about one cent: USDC ($1) 2,
 * ETH ($3,000) 6, WBTC ($90,000) 7; capped by the token's own decimals and at 8. Without a price: 6.
 * Max buttons fill at this precision, so a stablecoin balance fills "19980.01", not "19980.01998".
 */
export function tokenInputDecimals(priceUsd: number | null | undefined, tokenDecimals = 18): number {
  const cap = Math.max(0, Math.min(tokenDecimals, 8))
  if (priceUsd == null || !Number.isFinite(priceUsd) || priceUsd <= 0) return Math.min(6, cap)
  return Math.max(0, Math.min(cap, Math.ceil(Math.log10(priceUsd * 100) - 1e-9)))
}

export function parsePositiveActionAmount(value: string): number | null {
  const trimmed = value.trim()
  if (!DECIMAL_INPUT_PATTERN.test(trimmed)) return null

  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_ACTION_AMOUNT) return null

  return parsed
}

export function parseActionPercentBps(value: string): number | null {
  const parsed = parsePositiveActionAmount(value)
  if (parsed == null || parsed > 100) return null

  return Math.round(parsed * 100)
}
