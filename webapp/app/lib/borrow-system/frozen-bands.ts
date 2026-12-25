import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import type { CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"

/** One rule for both networks: a Sandbox band is never frozen. */

type FrozenDoc = Pick<CollateralMarketDoc, "slug" | "pool" | "kind" | "frozen" | "chainId">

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

export function bandSlugOf(marketId: string): string {
  const at = marketId.indexOf("--")
  return at < 0 ? marketId : marketId.slice(0, at)
}

export function frozenBandSlugs(docs: readonly Pick<FrozenDoc, "slug" | "frozen">[]): Set<string> {
  return new Set(docs.filter((doc) => doc.frozen).map((doc) => doc.slug))
}

export function activeBandFor(slug: string, docs: readonly FrozenDoc[], kind?: FrozenDoc["kind"]): string | null {
  const band = docs.find((doc) => doc.slug === slug)
  if (!band?.frozen) return null
  const pool = band.pool.toLowerCase()
  const open = docs.filter((doc) => doc.chainId === band.chainId && doc.pool.toLowerCase() === pool && !doc.frozen)
  return (open.find((doc) => doc.kind === (kind ?? band.kind)) ?? open[0])?.slug ?? null
}

export function frozenMarketRedirect(product: string, kind: string, marketId: string | undefined, docs: readonly FrozenDoc[]): string | null {
  if (!marketId || !frozenRefuses(product, kind)) return null
  if (product === "borrow" && kind === "borrow") return null
  const slug = bandSlugOf(marketId)
  // A Loop market's id names its pool's Full range band (`loopMarketSlug`), never a Custom range one.
  const active = activeBandFor(slug, docs, product === "loop" ? "full-range" : undefined)
  return active ? `${active}${marketId.slice(slug.length)}` : null
}
