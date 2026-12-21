import { lpPoolLabel, type LpPoolLabel } from "./market-labels"

/**
 * A picker row's two lines: the same as the Portfolio rows' (`lpPoolLabel`), so a pool reads alike everywhere
 * ("WETH / USDC", then "v3 · 0.30%").
 */
export function lpPickerLabel(input: {
  name: string
  venue: string | null | undefined
  feeTier?: string | null
}): LpPoolLabel {
  return lpPoolLabel(input)
}
