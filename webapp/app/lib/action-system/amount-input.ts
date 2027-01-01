import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { localeSeparators } from "@/app/lib/currency/locale-digits"

const DECIMAL_INPUT_PATTERN =/^(?:\d+(?:\.\d*)?|\.\d+)$/

// Cap the accepted magnitude far below 1e21, the point where Number.toFixed switches to exponential notation ("1e+30") that downstream fixed-point parsing rejects and throws on.
const MAX_ACTION_AMOUNT = 1e15

const SPACE_CHAR = /[\s\u00a0\u202f]/
const isDigit = (char: string | undefined) => char !== undefined && char >= "0" && char <= "9"
const isSeparator = (char: string | undefined) => char === "." || char === ","
const ARABIC_GROUP = "\u066c"

/** Arabic-Indic and Persian digits as 0-9, the Arabic decimal mark as ".", one character for one so caret positions hold. */
export function normalizeTypedDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06f0-\u06f9\u066b]/g, (char) => {
    const code = char.charCodeAt(0)
    if (code === 0x066b) return "."
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660)
  })
}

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

/** It ends at anything else ("1e9" → "1", "-5" → ""). */
function leadingNumberText(value: string): string {
  const text = value.trim()
  let result = ""
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!
    if (isDigit(char) || isSeparator(char)) {
      result += char
    } else if ((SPACE_CHAR.test(char) || char === "'" || char === "\u2019" || char === ARABIC_GROUP) && isDigit(result.at(-1)) && isDigit(text[index + 1])) {
      continue
    } else {
      break
    }
  }
  return result
}

function areThousandsGroups(groups: string[]): boolean {
  if (groups.length < 2) return false
  return (
    /^[1-9]\d{0,2}$/.test(groups[0]!) &&
    groups.slice(1, -1).every((group) => /^\d{2,3}$/.test(group)) &&
    /^\d{3}$/.test(groups.at(-1)!)
  )
}

const EXPONENT_PATTERN = /^(\d+(?:[.,]\d*)?|[.,]\d+)e([+-]?\d{1,3})$/i

/** An amount as a person wrote it, whole (typed into a plain field, or pasted), as a plain decimal ("1234.5"). Written with an exponent, it is that amount ("1e18", "2e3" is 2000), never the digits around the "e". */
export function sanitizeDecimalInput(value: string, locale: string = getActiveLocale()): string {
  const normalized = normalizeTypedDigits(value)
  const exponent = EXPONENT_PATTERN.exec(normalized.trim())
  if (exponent) return maxFillAmount(`${exponent[1]!.replace(",", ".")}e${exponent[2]}`, 18)
  const text = leadingNumberText(normalized)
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

/** A plain decimal cut to at most `maxDecimals` places: a token can't hold more ("0.1234…" past 18 on ETH). */
export function cutDecimals(value: string, maxDecimals = 18): string {
  const dot = value.indexOf(".")
  return dot < 0 ? value : value.slice(0, dot + 1 + Math.max(0, maxDecimals))
}

/** What the amount field keeps of an edit: at most `maxDecimals` places (a token can't hold more), and `previous` when the edit goes past the largest amount a form reads. */
export function boundedAmount(next: string, previous: string, maxDecimals = 18): string {
  const cut = cutDecimals(next, maxDecimals)
  return Number(cut) > MAX_ACTION_AMOUNT ? previous : cut
}

/** The amount field's text for a sanitized amount, in the viewer's digits as every figure beside it: the whole part grouped ("22,232.5" in English, "22.232,5" in German, "22 232,5" in French, "1,23,456" in Hindi), the decimals exactly as typed, a trailing separator kept. */
export function groupDecimalInput(value: string, locale: string = getActiveLocale()): string {
  if (!value) return ""
  if (!/^\d*\.?\d*$/.test(value)) return value
  const { decimal } = localeSeparators(locale)
  const [whole = "", ...rest] = value.split(".")
  const grouped = /^[1-9]\d*$/.test(whole) ? new Intl.NumberFormat(locale, { useGrouping: true }).format(BigInt(whole)) : whole
  return rest.length > 0 ? `${grouped}${decimal}${rest.join("")}` : grouped
}

/** A plain field's text (Swap's Sell and Buy) for a sanitized amount: the digits as typed, ungrouped, with the viewer's decimal separator ("0,00001" in German beside the "0,02" it buys; it showed "0.00001"). readGroupedDecimalInput reads it back: with no thousands marks in the field, its one separator is always the decimal. */
export function localizeDecimalInput(value: string, locale: string = getActiveLocale()): string {
  if (!value || !/^\d*\.?\d*$/.test(value)) return value
  const { decimal } = localeSeparators(locale)
  return decimal === "." ? value : value.replace(".", decimal)
}

export function isAmountGroupChar(char: string | undefined, locale: string = getActiveLocale()): boolean {
  if (!char) return false
  const { group } = localeSeparators(locale)
  return char === group || (/\s|\u00a0|\u202f/.test(group) && /\s|\u00a0|\u202f/.test(char))
}

export type AmountFieldSelection = { start: number; end: number }

/** A typed comma marks thousands only when the app's language and the device both group with it: a comma keypad under an English page still types decimals. */
export function commaOnlyGroups(locale: string = getActiveLocale()): boolean {
  const device = typeof navigator === "undefined" ? undefined : navigator.language
  return localeSeparators(locale).group === "," && (!device || localeSeparators(device).group === ",")
}

/** The text the edit left alone is the field's own writing, so its separators are known: its thousands marks are dropped, its decimal is the decimal. */
export function readGroupedDecimalInput(
  next: string,
  previous: string,
  locale: string = getActiveLocale(),
  selection?: AmountFieldSelection | null,
  /** A comma already typed into this amount marked thousands, so the next one does too. */
  commaGrouped = false,
): string {
  next = normalizeTypedDigits(next)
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
  const keptDecimal = (keptBefore + keptAfter).includes(DECIMAL)
  let middle: string
  if (separators === 0) {
    // A letter or a sign typed into the amount changes nothing; a pasted "1e3" is its amount.
    const read = inserted.length === 1 ? inserted : sanitizeDecimalInput(inserted, locale)
    middle = keptDecimal ? [...read].filter(isDigit).join("") : [...read].filter((char) => isDigit(char) || char === ".").join("").replace(".", DECIMAL)
  } else if (keptDecimal) {
    if (inserted.length === 1 && suffixLength === 0) {
      const [whole = "", fraction = ""] = keptBefore.split(DECIMAL)
      if (/^[1-9]\d*$/.test(whole) && /^\d{3}$/.test(fraction)) return `${whole}${fraction}.`
    }
    middle = [...inserted].filter(isDigit).join("")
  } else if (inserted.length === 1) {
    // A first comma is read as the decimal ("1,5" is 1.5) until a third digit follows it ("1,000"); one after a
    // thousands comma marks thousands too, and the field writes the mark itself.
    middle = inserted === "," && commaGrouped && /^[1-9]\d*$/.test(keptBefore) && commaOnlyGroups(locale) ? "" : DECIMAL
  } else {
    middle = sanitizeDecimalInput(inserted, locale).replace(".", DECIMAL)
  }
  return plainDecimal(`${keptBefore}${middle}${keptAfter}`.replace(DECIMAL, "."))
}

/** Where the caret sits in the field's text, by what it follows: how many digits, and whether the decimal mark is right before it. */
export type AmountCaret = { digits: number; afterDecimal: boolean }

export function amountCaretOf(value: string, caret: number): AmountCaret {
  const before = normalizeTypedDigits(value.slice(0, Math.max(0, caret)))
  return { digits: [...before].filter(isDigit).length, afterDecimal: isSeparator(before.at(-1)) }
}

/** The caret's place in the field's new text: after the same digits, and past the decimal mark when one was just typed ("0," then 5 is "0,5", never "05,"). */
export function amountCaretPosition(display: string, caret: AmountCaret, locale: string = getActiveLocale()): number {
  let position = 0
  for (let seen = 0; position < display.length && seen < caret.digits; position += 1) {
    if (isDigit(display[position])) seen += 1
  }
  if (caret.afterDecimal && display[position] === localeSeparators(locale).decimal) position += 1
  return position
}

/** A settings field's draft (Max slippage, the deadline): digits and at most one decimal mark, "." or "," in any language; an edit that adds a second mark is refused. */
export function decimalDraft(next: string, previous: string): string {
  const text = [...normalizeTypedDigits(next)].filter((char) => isDigit(char) || isSeparator(char)).join("")
  return [...text].filter(isSeparator).length > 1 ? previous : text
}

/** The number a settings draft writes: "0,5" and "0.5" are both one half. */
export function readDecimalDraft(draft: string): number {
  const text = draft.trim().replace(",", ".")
  return text === "" || text === "." ? Number.NaN : Number(text)
}

// A non-negative decimal as String(number) or formatUnits writes it: "570.67", ".5", "5e-7", "1e+21".
const DECIMAL_TEXT_PATTERN = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d{1,3}))?$/i

/** The amount a Max button fills in: rounded DOWN to at most `maxDecimals` places (so it never exceeds the balance it came from) with trailing zeros dropped. */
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

/** A whole-token amount in base units, built from the digits the amount prints as and floored at the token's `decimals`, so it is never above the amount. parseUnits(amount.toFixed(decimals)) reads the float's binary digits instead: (0.1).toFixed(18) is "0.100000000000000006", 6 wei over 0.1. */
export function amountToUnits(amount: number | string, decimals: number): bigint {
  const places = Number.isInteger(decimals) && decimals > 0 ? decimals : 0
  const [whole = "0", fraction = ""] = maxFillAmount(amount, places).split(".")
  return BigInt(`${whole}${fraction.padEnd(places, "0")}`)
}

/** The decimal places a token amount needs so one step of its last digit is worth about one cent: USDC ($1) 2, ETH ($3,000) 6, WBTC ($90,000) 7; capped by the token's own decimals and at 8. */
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
