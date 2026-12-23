import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"

/**
 * Frozen band markets (Sepolia, 22 Dec: the 53 old wide bands left from the 21 Dec relist). A frozen reserve takes no
 * new pledge or borrow, so neither does an Avana market on it, and a loop opens with both; removing collateral,
 * repaying, deleveraging and closing still work. One rule for both networks: a Sandbox band is never frozen.
 */

type FrozenDoc = Pick<CollateralMarketDoc, "slug" | "pool" | "kind" | "frozen" | "chainId">

/** The main button's reason on a frozen market (a translation key, two words like every reason). */
export const MARKET_FROZEN = STATUS_LINES.marketFrozen

/** The actions a frozen market refuses, by product: the rest only reduce or leave a position. */
const FROZEN_KINDS: Readonly<Record<string, ReadonlySet<string>>> = {
  borrow: new Set(["supply", "borrow"]),
  loop: new Set(["loop"]),
}

/** Whether a frozen market refuses `product`'s `kind` (pledge, increase, borrow, open or add to a loop). */
export function frozenRefuses(product: string, kind: string): boolean {
  return FROZEN_KINDS[product]?.has(kind) ?? false
}

/** A band market's slug from a Borrow pool slug or a Loop market id ("sepolia-market-3-104--usdc" → "…-3-104"). */
export function bandSlugOf(marketId: string): string {
  const at = marketId.indexOf("--")
  return at < 0 ? marketId : marketId.slice(0, at)
}

/** The frozen band slugs of the listed markets. */
export function frozenBandSlugs(docs: readonly Pick<FrozenDoc, "slug" | "frozen">[]): Set<string> {
  return new Set(docs.filter((doc) => doc.frozen).map((doc) => doc.slug))
}

/**
 * Where a link to a frozen band's new pledge goes instead: the same pool's band of the same kind that is not frozen,
 * else the pool's other band that is not; null when the band is not frozen or its pool has no active band. `kind`
 * picks the kind to look for first instead (a Loop market is keyed by its pool's Full range band).
 */
export function activeBandFor(slug: string, docs: readonly FrozenDoc[], kind?: FrozenDoc["kind"]): string | null {
  const band = docs.find((doc) => doc.slug === slug)
  if (!band?.frozen) return null
  const pool = band.pool.toLowerCase()
  const open = docs.filter((doc) => doc.chainId === band.chainId && doc.pool.toLowerCase() === pool && !doc.frozen)
  return (open.find((doc) => doc.kind === (kind ?? band.kind)) ?? open[0])?.slug ?? null
}

/**
 * An action URL's `market` on a frozen band, moved to its pool's active band (a Loop id keeps its debt suffix); null
 * when it stays (not frozen, an action a frozen market allows, or no active band to move to).
 */
export function frozenMarketRedirect(product: string, kind: string, marketId: string | undefined, docs: readonly FrozenDoc[]): string | null {
  if (!marketId || !frozenRefuses(product, kind)) return null
  // A borrow keeps its market: the wallet's collateral sits on that band, so the button says why instead.
  if (product === "borrow" && kind === "borrow") return null
  const slug = bandSlugOf(marketId)
  // A Loop market's id names its pool's Full range band (`loopMarketSlug`), never a Custom range one.
  const active = activeBandFor(slug, docs, product === "loop" ? "full-range" : undefined)
  return active ? `${active}${marketId.slice(slug.length)}` : null
}
