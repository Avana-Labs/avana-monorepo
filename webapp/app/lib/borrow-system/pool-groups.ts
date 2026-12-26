/**
 * Borrow lists one row and one page per pair on its Spoke. Avana lists each pool as band markets (Full range, Custom
 * band) and RiskModule.routeOf places a pledged NFT in the band its ticks fit, so users never choose a band; a chain
 * can also list a pool of the same pair per fee tier (0.01%, 0.05%). The pair reads as its canonical band (Full range
 * when listed, the lowest market first), and an action runs in the band of the NFT it acts on, in that NFT's pool.
 */
import { maxLtvPctFromCollateralFactor, type BorrowPoolRow } from "@/app/lib/borrow-market-rows"
import { feeTierLabel } from "@/app/lib/borrow-system/fee-tier"
import type { CollateralBandFigures, CollateralMarketDoc } from "@/app/lib/detail-page/collateral-bands"
import { currentCollateralValueUsd6 } from "@/app/lib/borrow-system/model/valuation"
import type { BorrowAccountState, BorrowMarketRecord } from "@/app/lib/borrow-system/model/types"

type BandDoc = Pick<CollateralMarketDoc, "chainId" | "slug" | "marketId" | "kind" | "pool" | "name" | "spoke" | "tokens">

const poolKeyOf = (doc: BandDoc) => `${doc.chainId}:${doc.pool.toLowerCase()}`

export function pairKeyOf(doc: BandDoc): string {
  const tokens = doc.tokens
  if (!doc.spoke || !tokens || tokens.length !== 2) return poolKeyOf(doc)
  return `${doc.chainId}:${doc.spoke.toLowerCase()}:${tokens.map((token) => token.toLowerCase()).sort().join("/")}`
}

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

export function poolBandSlugs(slug: string, docs: readonly BandDoc[]): string[] {
  const doc = docs.find((entry) => entry.slug === slug)
  if (!doc) return [slug]
  const key = pairKeyOf(doc)
  return docs
    .filter((entry) => pairKeyOf(entry) === key)
    .sort(canonicalFirst)
    .map((entry) => entry.slug)
}

export function canonicalBandSlug(slug: string, docs: readonly BandDoc[]): string {
  return poolBandSlugs(slug, docs)[0] ?? slug
}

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
    // The band with the highest Max LTV states the pool's, with its own threshold.
    const top = bandRows.reduce((best, row) =>
      maxLtvPctFromCollateralFactor(row.ltv, row.liquidationThresholdPct) > maxLtvPctFromCollateralFactor(best.ltv, best.liquidationThresholdPct) ? row : best,
    )
    return {
      ...canonical,
      id: canonical.id,
      ...bandIds,
      feeTier: feeTiers.join(" · "),
      tvlUsd,
      ltv: top.ltv,
      liquidationThresholdPct: top.liquidationThresholdPct,
      availableUsd: Math.max(...bandRows.map((row) => row.availableUsd)),
      collateralExampleUsd: bandRows.reduce((sum, row) => sum + row.collateralExampleUsd, 0),
      ...(capacityFilledPct != null ? { capacityFilledPct } : {}),
      ...(change24hPct != null ? { change24hPct } : {}),
      ...(events.length > 0 ? { events: [...new Map(events.map((event) => [event.label, event])).values()] } : {}),
    }
  })
}

/** The Borrow figures (TVL, capacity filled) of each band market, by slug, for the Collateral bands section. Without the option a band without a row has no figures, so a chain never shows one band's debt for another. */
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

export type PoolNftOption = {
  id: string
  marketId: string
  source: "pledged" | "wallet"
  positionKey?: `0x${string}`
  walletUsd6?: bigint
  /** A pledged NFT's collateral value (USD, 6 decimals), when its market is known. */
  valueUsd6?: bigint
}

const largestFirst = (a?: bigint, b?: bigint) => {
  const left = a ?? -1n
  const right = b ?? -1n
  return right > left ? 1 : right < left ? -1 : 0
}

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
