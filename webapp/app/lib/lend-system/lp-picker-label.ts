import { lpPoolLabel, type LpPoolLabel } from "./market-labels"

const FEE = /\d+(?:\.\d+)?%/

/** The pool's kind, as short as its venue allows: a Uniswap version, Aerodrome's Slipstream, Balancer's reCLAMM. */
function poolKind(venue: string): string | null {
  const place = venue.toLowerCase()
  const uniswap = place.match(/uniswap\s*(v\d)/)
  if (uniswap) return uniswap[1]!
  if (/slipstream/.test(place)) return "Slipstream"
  if (/reclamm/.test(place)) return "reCLAMM"
  if (/\bstable/.test(place)) return "Stable"
  if (/\bvolatile/.test(place)) return "Volatile"
  if (/\bcorrelated/.test(place)) return "Correlated"
  return null
}

/**
 * A picker row's two lines, short enough never to be cut: the pair alone (`lpPoolLabel`'s, weights taken out), then
 * the pool's kind and fee tier ("v3 · 0.30%", "Slipstream · 0.05%", "Stable · 0.05%"), or a weighted pool's weights
 * ("80/20 weighted"). The venue's logo stands for its name, so no "Uniswap" or "Blue-Chip". `feeTier` may be any text
 * that ends in the fee ("Uniswap v3 Blue-Chip LPs 0.30%").
 */
export function lpPickerLabel({
  name,
  venue,
  feeTier,
}: {
  name: string
  venue: string | null | undefined
  feeTier?: string | null
}): LpPoolLabel {
  const fee = feeTier?.match(FEE)?.[0] ?? null
  const full = lpPoolLabel({ name, venue, feeTier: fee })
  if (full.detail?.key === "{weights} weighted") return full
  const kind = poolKind(venue ?? "")
  if (kind && fee) return { pair: full.pair, detail: { key: "{kind} · {fee}", vars: { kind, fee } } }
  if (kind) return { pair: full.pair, detail: { key: kind } }
  if (fee) return { pair: full.pair, detail: { key: fee } }
  return { pair: full.pair, detail: null }
}
