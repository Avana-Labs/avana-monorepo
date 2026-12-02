const DECIMAL_INPUT_PATTERN = /^(?:\d+(?:\.\d*)?|\.\d+)$/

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

/**
 * The amount field's text for a sanitized amount: the whole part grouped with commas (en-US, as every
 * amount in the app reads), the decimals exactly as typed, a trailing "." kept. "22232.5" → "22,232.5".
 */
export function groupDecimalInput(value: string): string {
  if (!value) return ""
  const [whole = "", ...rest] = value.split(".")
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return rest.length > 0 ? `${grouped}.${rest.join("")}` : grouped
}

/**
 * Reads the grouped field back into a sanitized amount. Commas in the field are its grouping and are
 * dropped, except a comma the user just typed: that is the decimal key of a comma-decimal keyboard
 * (de, fr, es…), so "1" + "," reads "1.".
 */
export function readGroupedDecimalInput(next: string, previous: string): string {
  let text = next
  if (next.length === previous.length + 1) {
    let index = 0
    while (index < previous.length && next[index] === previous[index]) index += 1
    if (next[index] === "," && !previous.includes(".")) text = `${next.slice(0, index)}.${next.slice(index + 1)}`
  }
  return sanitizeDecimalInput(text.replace(/,/g, ""))
}

/**
 * The amount a Max button fills in: rounded DOWN to at most `maxDecimals` places (so it never exceeds the
 * balance it came from) with trailing zeros dropped. 19980.01998001998 → "19980.01998"; an 18-decimal unit
 * string ("19980.019980019980019980") → "19980.01998".
 */
export function maxFillAmount(value: number | string, maxDecimals = 6): string {
  let text: string
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return "0"
    const scale = 10 ** maxDecimals
    text = (Math.floor(value * scale) / scale).toFixed(maxDecimals)
  } else {
    text = value.trim()
  }
  const [whole = "0", fraction = ""] = text.split(".")
  const kept = fraction.slice(0, maxDecimals).replace(/0+$/, "")
  return kept ? `${whole}.${kept}` : whole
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
