/**
 * Borrow lists one row and one page per pair on its Spoke. Avana lists each pool as band markets (Full range, Custom
 * band) and RiskModule.routeOf places a pledged NFT in the band its ticks fit, so users never choose a band; a chain
 * can also list a pool of the same pair per fee tier (0.01%, 0.05%). The pair reads as its canonical band (Full range
 * when listed, the lowest market first), and an action runs in the band of the NFT it acts on, in that NFT's pool.
 */
import type { BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { feeTierLabel } from "@/app/lib/borrow-system/fee-tier"
import type { CollateralBandFigures, CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { currentCollateralValueUsd6 } from "@/app/lib/borrow-system/model/valuation"
import type { BorrowAccountState, BorrowMarketRecord } from "@/app/lib/borrow-system/model/types"

type BandDoc = Pick<CollateralMarketDoc, "chainId" | "slug" | "marketId" | "kind" | "pool" | "name" | "spoke" | "tokens">

const poolKeyOf = (doc: BandDoc) => `${doc.chainId}:${doc.pool.toLowerCase()}`

/**
 * The market a band belongs to: its pair on its Spoke, so every pool of the same two tokens there (one per fee tier)
 * reads as one. A band whose doc does not name its Spoke and tokens (the Sandbox's) keeps its pool's key.
 */
export function pairKeyOf(doc: BandDoc): string {
  const tokens = doc.tokens
  if (!doc.spoke || !tokens || tokens.length !== 2) return poolKeyOf(doc)
  return `${doc.chainId}:${doc.spoke.toLowerCase()}:${tokens.map((token) => token.toLowerCase()).sort().join("/")}`
}

/** The pools' fee tiers of a pair's bands, lowest first ("0.01%", "0.05%"); empty when their names do not give them. */
function pairFeeTiers(bandDocs: readonly BandDoc[]): string[] {
  const fees = new Map<string, number>()
  for (const doc of bandDocs) {
    const label = feeTierLabel(doc)
    if (label) fees.set(label, Number.parseFloat(label))
  }
  return [...fees.entries()].sort((a, b) => a[1] - b[1]).map(([label]) => label)
}

const canonicalFirst = (a: BandDoc, b: BandDoc) =>
  Number(b.kind === "full-range") - Number(a.kind === "full-range") || Number(a.marketId) - Number(b.marketId)

/**
 * The band market slugs of the market `slug` belongs to (every band of every pool of its pair on its Spoke),
 * canonical first; just `slug` when it is not listed.
 */
export function poolBandSlugs(slug: string, docs: readonly BandDoc[]): string[] {
  const doc = docs.find((entry) => entry.slug === slug)
  if (!doc) return [slug]
  const key = pairKeyOf(doc)
  return docs
    .filter((entry) => pairKeyOf(entry) === key)
    .sort(canonicalFirst)
    .map((entry) => entry.slug)
}

/** The market's canonical band slug (its page's URL). */
export function canonicalBandSlug(slug: string, docs: readonly BandDoc[]): string {
  return poolBandSlugs(slug, docs)[0] ?? slug
}

/**
 * One row per pair on its Spoke (each of its pools' bands, listed in `bandIds`). TVL and the wallet's collateral are summed over the bands;
 * LTV is up to the best band's; the debt reserves (and so the available liquidity) are the Spoke's, shared by the
 * bands; the fee APR and premium are the canonical band's; capacity filled is weighted by TVL. The band label gives way
 * to the pair's fee tiers ("0.01% · 0.05%") when the bands' names give them, else it is dropped.
 */
export function groupBorrowPoolRows(rows: readonly BorrowPoolRow[], docs: readonly BandDoc[]): BorrowPoolRow[] {
  const groups = new Map<string, BorrowPoolRow[]>()
  for (const row of rows) {
    const doc = docs.find((entry) => entry.slug === row.id)
    const key = doc ? pairKeyOf(doc) : `row:${row.id}`
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  return [...groups.values()].map((bandRows) => {
    const bandDocs = bandRows.flatMap((row) => docs.filter((entry) => entry.slug === row.id))
    const feeTiers = pairFeeTiers(bandDocs)
    const bandSlugs = poolBandSlugs(bandRows[0]!.id, docs)
    const bandIds = bandSlugs.length > 1 ? { bandIds: bandSlugs } : {}
    if (bandRows.length === 1) {
      return feeTiers.length > 0 ? { ...bandRows[0]!, ...bandIds, feeTier: feeTiers.join(" · ") } : { ...bandRows[0]!, ...bandIds }
    }
    const canonicalSlug = bandSlugs[0]
    const canonical = bandRows.find((row) => row.id === canonicalSlug) ?? bandRows[0]!
    const tvlUsd = bandRows.reduce((sum, row) => sum + row.tvlUsd, 0)
    const weighted = (pick: (row: BorrowPoolRow) => number | undefined) => {
      const known = bandRows.filter((row) => pick(row) != null)
      const weight = known.reduce((sum, row) => sum + row.tvlUsd, 0)
      return known.length === 0
        ? undefined
        : weight > 0
          ? known.reduce((sum, row) => sum + pick(row)! * row.tvlUsd, 0) / weight
          : pick(known[0]!)
    }
    const capacityFilledPct = weighted((row) => row.capacityFilledPct)
    const change24hPct = weighted((row) => row.change24hPct)
    const events = bandRows.flatMap((row) => row.events ?? [])
    return {
      ...canonical,
      id: canonical.id,
      ...bandIds,
      feeTier: feeTiers.join(" · "),
      tvlUsd,
      ltv: Math.max(...bandRows.map((row) => row.ltv)),
      availableUsd: Math.max(...bandRows.map((row) => row.availableUsd)),
      collateralExampleUsd: bandRows.reduce((sum, row) => sum + row.collateralExampleUsd, 0),
      ...(capacityFilledPct != null ? { capacityFilledPct } : {}),
      ...(change24hPct != null ? { change24hPct } : {}),
      ...(events.length > 0 ? { events: [...new Map(events.map((event) => [event.label, event])).values()] } : {}),
    }
  })
}

/**
 * The Borrow figures (TVL, capacity filled) of each band market, by slug, for the Collateral bands section. A chain lists
 * every band market as a Borrow row of its own. The Sandbox lists one row per pool and cuts both bands from it
 * (`sandbox-mode/collateral-bands`), so its Custom band has no row: with `poolRowFallback`, a band without a row reads
 * its pool's capacity filled, and so carries the same share of the pool's debt as of its TVL. Its TVL stays the band's
 * own. Without the option a band without a row has no figures, so a chain never shows one band's debt for another.
 */
export function bandFiguresFromRows(
  rows: readonly Pick<BorrowPoolRow, "id" | "tvlUsd" | "capacityFilledPct">[],
  docs: readonly BandDoc[],
  options: { poolRowFallback?: boolean } = {},
): (slug: string) => CollateralBandFigures | null {
  return (slug) => {
    const own = rows.find((row) => row.id === slug)
    if (own) return { tvlUsd: own.tvlUsd, capacityFilledPct: own.capacityFilledPct }
    if (!options.poolRowFallback) return null
    const pool = rows.find((row) => row.id === canonicalBandSlug(slug, docs))
    return pool?.capacityFilledPct != null ? { capacityFilledPct: pool.capacityFilledPct } : null
  }
}

/** An NFT the pool sidebar can act on, and the band market it runs in. */
export type PoolNftOption = {
  id: string
  marketId: string
  /** A pledged NFT (its recorded market) or the wallet's LP not yet pledged (the market routeOf gives its ticks). */
  source: "pledged" | "wallet"
  positionKey?: `0x${string}`
  walletUsd6?: bigint
  /** A pledged NFT's collateral value (USD, 6 decimals), when its market is known. */
  valueUsd6?: bigint
}

/** Largest first; an NFT whose value is unknown last. */
const largestFirst = (a?: bigint, b?: bigint) => {
  const left = a ?? -1n
  const right = b ?? -1n
  return right > left ? 1 : right < left ? -1 : 0
}

/**
 * The wallet's NFTs in a pool's bands: each pledged NFT with its recorded market, and the wallet's unpledged LP per
 * band (the balance reader routes each NFT with routeOf on its ticks). C15: each kind is listed largest first (a
 * pledged NFT valued in its market when `markets` is given), so an action's default NFT is the wallet's largest.
 */
export function poolNftOptions(
  account: BorrowAccountState | null | undefined,
  bandSlugs: readonly string[],
  markets?: Readonly<Record<string, BorrowMarketRecord>>,
) {
  if (!account) return []
  const bands = new Set(bandSlugs)
  const pledged: PoolNftOption[] = (account.collateralPositions ?? [])
    .filter((position) => bands.has(position.marketId) && position.positionKey)
    .map((position) => {
      const market = markets?.[position.marketId]
      return {
        id: `pledged:${position.positionKey}`,
        marketId: position.marketId,
        source: "pledged" as const,
        positionKey: position.positionKey,
        ...(market ? { valueUsd6: currentCollateralValueUsd6(position, market) } : {}),
      }
    })
    .sort((a, b) => largestFirst(a.valueUsd6, b.valueUsd6))
  const wallet: PoolNftOption[] = bandSlugs
    .filter((slug) => (account.walletLpBalancesUsd6?.[slug] ?? 0n) > 0n)
    .map((slug) => ({
      id: `wallet:${slug}`,
      marketId: slug,
      source: "wallet" as const,
      walletUsd6: account.walletLpBalancesUsd6?.[slug],
    }))
    .sort((a, b) => largestFirst(a.walletUsd6, b.walletUsd6))
  return [...pledged, ...wallet]
}

/**
 * The band an action on the pool page runs in: the selected NFT's, else the band of the wallet's first NFT the action
 * needs (unpledged LP to pledge, a pledged NFT to remove, claim or increase), else the canonical band.
 */
export function bandForAction(
  kind: "supply" | "remove" | "claim" | "increase",
  options: readonly PoolNftOption[],
  bandSlugs: readonly string[],
  selectedId?: string | null,
): string {
  const selected = options.find((option) => option.id === selectedId)
  if (selected) return selected.marketId
  const wanted = kind === "supply" ? "wallet" : "pledged"
  const first =
    kind === "supply"
      ? [...options]
          .filter((option) => option.source === wanted)
          .sort((a, b) => ((b.walletUsd6 ?? 0n) > (a.walletUsd6 ?? 0n) ? 1 : -1))[0]
      : options.find((option) => option.source === wanted)
  return first?.marketId ?? bandSlugs[0] ?? ""
}
