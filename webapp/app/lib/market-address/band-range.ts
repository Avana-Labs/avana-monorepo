/** A band market as a pool's list gives it: its kind and its ticks, with its two tokens' decimals when known. */
export type BandOfPool = {
  kind: "full-range" | "custom-range"
  bandLower: number
  bandUpper: number
  tokenDecimals?: readonly number[]
}

const FULL_RANGE_TICK = 887_000

/** A price as an address writes it: plain digits, two decimals from 1 up, two significant figures below. */
function priceWord(price: number): string {
  if (price >= 1_000) return Math.round(price).toLocaleString("en-US", { useGrouping: false })
  const decimals = price >= 1 ? 2 : Math.min(20, 1 - Math.floor(Math.log10(price)))
  return price.toFixed(decimals).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")
}

/**
 * A band's name in an action address: `full`, or `custom-<lower>-<upper>`, its price range in token1 per token0
 * (`custom-0.99-1.01`). An action address names `custom` alone where a pool has one Custom range band.
 */
export function bandRangeLabel(band: BandOfPool): string {
  if (band.kind === "full-range") return "full"
  const [decimals0, decimals1] = band.tokenDecimals ?? []
  if (decimals0 === undefined || decimals1 === undefined) return "custom"
  if (Math.abs(band.bandLower) >= FULL_RANGE_TICK || Math.abs(band.bandUpper) >= FULL_RANGE_TICK) return "custom"
  const at = (tick: number) => Math.pow(1.0001, tick) * 10 ** (decimals0 - decimals1)
  const lower = at(band.bandLower)
  const upper = at(band.bandUpper)
  if (!(lower > 0 && upper > 0 && Number.isFinite(lower) && Number.isFinite(upper))) return "custom"
  return `custom-${priceWord(lower)}-${priceWord(upper)}`
}
