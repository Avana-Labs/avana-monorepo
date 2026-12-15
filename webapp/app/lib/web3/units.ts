/**
 * viem's `formatUnits`, `parseUnits` and `zeroAddress`, copied from viem's import-free `utils/unit/Value.ts` (MIT) so a
 * first-load module can use them without the "viem" entry point: through it, Turbopack bundled viem's error classes
 * and @noble/hashes into the home page (about 72 KiB gzip, bundle analysis 14 Dec 2026). The test checks both agree.
 */

export const zeroAddress = "0x0000000000000000000000000000000000000000" as const

function assertDecimals(decimals: number) {
  if (!Number.isInteger(decimals) || decimals < 0) throw new Error(`\`decimals\` must be a non-negative integer. Got \`${decimals}\`.`)
}

/** `value` divided by 10^decimals, as a decimal string without trailing zeros. */
export function formatUnits(value: bigint, decimals: number): string {
  assertDecimals(decimals)
  let display = value.toString()
  const negative = display.startsWith("-")
  if (negative) display = display.slice(1)
  display = display.padStart(decimals, "0")
  const integer = display.slice(0, display.length - decimals)
  const fraction = display.slice(display.length - decimals).replace(/(0+)$/, "")
  return `${negative ? "-" : ""}${integer || "0"}${fraction ? `.${fraction}` : ""}`
}

/** Adds 1 to a digit string with carry; one digit longer when the carry overflows. */
function carry(digits: string): string {
  const out = digits.split("")
  for (let i = out.length - 1; i >= 0; i--) {
    const d = Number.parseInt(out[i]!, 10) + 1
    if (d < 10) {
      out[i] = String(d)
      return out.join("")
    }
    out[i] = "0"
  }
  return `1${out.join("")}`
}

/** A decimal string times 10^decimals, rounded half away from zero past `decimals` places. */
export function parseUnits(value: string, decimals: number): bigint {
  assertDecimals(decimals)
  if (!/^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(value)) throw new Error(`Value \`${value}\` is not a valid decimal number.`)
  let [integer = "", fraction = "0"] = value.split(".")
  const negative = integer.startsWith("-")
  if (negative) integer = integer.slice(1)
  if (integer === "") integer = "0"
  fraction = fraction.replace(/(0+)$/, "")
  if (decimals === 0) {
    if (fraction.length > 0 && Number.parseInt(fraction[0]!, 10) >= 5) integer = `${BigInt(integer) + 1n}`
    fraction = ""
  } else if (fraction.length > decimals) {
    const left = fraction.slice(0, decimals)
    if (Number.parseInt(fraction.slice(decimals, decimals + 1), 10) >= 5) {
      const carried = carry(left)
      if (carried.length > decimals) {
        fraction = carried.slice(1)
        integer = `${BigInt(integer) + 1n}`
      } else fraction = carried
    } else fraction = left
  } else fraction = fraction.padEnd(decimals, "0")
  return BigInt(`${negative ? "-" : ""}${integer}${fraction}`)
}
