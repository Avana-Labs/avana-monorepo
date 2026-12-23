import { getActiveLocale } from "@/app/lib/currency/active-rate"
import { localeSeparators } from "@/app/lib/currency/locale-digits"

const DECIMAL_INPUT_PATTERN =/^(?:\d+(?:\.\d*)?|\.\d+)$/

// Cap the accepted magnitude far below 1e21, the point where Number.toFixed
// switches to exponential notation ("1e+30") that downstream fixed-point
// parsing rejects and throws on. Any amount past this is treated as invalid
// rather than crashing the preview.
const MAX_ACTION_AMOUNT = 1e15

/**
 * Validate a decimal amount as the user types, without silently rewriting it. A comma is accepted
 * as the decimal separator (the app ships comma-decimal locales like de/fr/es), so "1,5" normalizes
 * to "1.5" rather than "15". Only the first separator is kept; a stray second separator or any other
 * invalid character stops parsing rather than concatenating the digits around it ("1.2.3"→"1.2",
 * "1e9"→"1", "-5"→""). A trailing "." is preserved so incremental typing stays fluid.
 */
export function sanitizeDecimalInput(value: string): string {
  let result = ""
  let hasSeparator = false
  for (const char of value.trim()) {
    if (char >= "0" && char <= "9") {
      result += char
    } else if (char === "." || char === ",") {
      if (hasSeparator) break
      result += "."
      hasSeparator = true
    } else {
      break
    }
  }
  return result
}

/** A typed amount, sanitized and cut to `maxDecimals` places: a token can't hold more ("0.1234…" past 18 on ETH). */
export function typedAmount(value: string, maxDecimals = 18): string {
  const clean = sanitizeDecimalInput(value)
  const dot = clean.indexOf(".")
  return dot < 0 ? clean : clean.slice(0, dot + 1 + Math.max(0, maxDecimals))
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

/** Whether a character of the amount field is a thousands separator in the viewer's digits (the caret skips them). */
export function isAmountGroupChar(char: string | undefined, locale: string = getActiveLocale()): boolean {
  if (!char) return false
  const { group } = localeSeparators(locale)
  return char === group || (/\s|\u00a0|\u202f/.test(group) && /\s|\u00a0|\u202f/.test(char))
}

/**
 * Reads the grouped field back into a sanitized amount ("22.232,5" in German → "22232.5"). Its thousands separators are
 * dropped. A "," or "." the user just typed with no decimals yet is the decimal key, whatever the keyboard ("1" + ","
 * reads "1." in English, "1" + "." reads "1." in German). A pasted "1234.56" in a comma-decimal language is read as
 * written, since a "." there is never followed by a group of three; typing or deleting next to the field's own
 * grouping ("22.232" + "5") never is.
 */
export function readGroupedDecimalInput(next: string, previous: string, locale: string = getActiveLocale()): string {
  const { decimal } = localeSeparators(locale)
  const DECIMAL = "\u0000"
  let text = next
  if (next.length === previous.length + 1) {
    let index = 0
    while (index < previous.length && next[index] === previous[index]) index += 1
    if ((next[index] === "," || next[index] === ".") && !previous.includes(decimal)) {
      text = `${next.slice(0, index)}${DECIMAL}${next.slice(index + 1)}`
    }
  }
  if (!text.includes(DECIMAL)) {
    const pasted = next.length - previous.length > 1
    if (pasted && decimal !== "." && !text.includes(decimal) && /^\d*\.\d{0,2}$|^\d*\.\d{4,}$/.test(text.trim())) {
      // "1234.56" pasted into a German field: a decimal point, not a thousands separator.
      text = text.replace(".", DECIMAL)
    } else {
      const at = text.indexOf(decimal)
      if (at >= 0) text = `${text.slice(0, at)}${DECIMAL}${text.slice(at + 1)}`
    }
  }
  const digits = [...text].filter((char) => char === DECIMAL || (!isAmountGroupChar(char, locale) && char !== ",")).join("")
  return sanitizeDecimalInput(digits.replace(DECIMAL, "."))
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
