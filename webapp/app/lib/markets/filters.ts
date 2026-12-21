/**
 * Faceted market filters shared by Lend / Borrow: Chains, Hubs, Markets and Assets.
 *
 * Every page reduces its rows to a `FilterableItem` (which chains, hub, markets and assets the
 * row belongs to); the filter bar then only deals with ids. Facets combine with AND, the options
 * inside one facet with OR, and an empty facet means "no constraint".
 */

import { categorizeMarket, CATEGORY_CHIPS, type MarketCategory } from "@/app/lib/markets/category"
import { tokenDisplayName } from "@/app/lib/markets/token-names"
import { displayChainKey, SOLANA_CHAIN_ID, type ChainKey } from "@/app/lib/chains"

// ----- Chains ----------------------------------------------------------------

/** The app's EVM chains, plus Solana for the Sandbox catalog's Solana DEX Spokes. */
export type ChainId = ChainKey | "solana"

export type FilterOption<Id extends string = string> = {
  id: Id
  /** English label; translated at render time unless `brand` is set. */
  label: string
  /** Proper nouns (chains, DEXes) render as-is in every locale. */
  brand?: boolean
  iconSrc?: string
  /** Listed for the roadmap but no market uses it yet: shown disabled with a "Soon" tag. */
  soon?: boolean
}

export const CHAIN_OPTIONS: ReadonlyArray<FilterOption<ChainId>> = [
  { id: "ethereum", label: "Ethereum", brand: true, iconSrc: "/asset-icons/eth.png" },
  { id: "base", label: "Base", brand: true, iconSrc: "/asset-icons/base.png" },
  // Listed only in Sandbox (SANDBOX_CHAINS): no network mode or deployment enables it.
  { id: "solana", label: "Solana", brand: true, iconSrc: "/asset-icons/sol.png" },
]

/** The chains the Sandbox catalog lists markets on: Ethereum and Base, and Solana for its Solana DEX Spokes. */
export const SANDBOX_CHAINS: readonly ChainId[] = ["ethereum", "base", "solana"]

/**
 * List rows do not carry their chain yet, so every row matches every chain option. Derive the
 * chain per row from services/convex `chainId` when the rows carry it.
 */
export const MARKET_CHAINS: readonly ChainId[] = ["ethereum", "base"]

/**
 * The chain filter id of an EVM chain id (this network's ids from env, then Ethereum's and Base's public ids, so the
 * Sandbox's mainnet-id markets filter on every build: `displayChainKey`), or "solana" for the Solana sentinel the
 * Sandbox's Solana markets carry.
 */
export function chainFilterId(chainId: number | undefined): ChainId | null {
  if (chainId === SOLANA_CHAIN_ID) return "solana"
  return displayChainKey(chainId)
}

// ----- Hubs ------------------------------------------------------------------

/**
 * The Hubs filter lists the Hubs the page's rows belong to, by Hub address, with the label
 * services/convex gives each Hub ("Avana Ethereum Hub"). Hub names are proper nouns.
 */
export function hubFilterOptions(items: readonly FilterableItem[]): FilterOption[] {
  const byId = new Map<string, FilterOption>()
  for (const item of items) {
    if (item.hub && !byId.has(item.hub))
      byId.set(item.hub, { id: item.hub, label: item.hubLabel || item.hub, brand: true })
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "en"))
}

// ----- Markets ---------------------------------------------------------------

const categoryOptions = (product: "lend" | "loop"): ReadonlyArray<FilterOption<MarketCategory>> =>
  CATEGORY_CHIPS[product]
    .filter((chip): chip is { id: MarketCategory; label: string } => chip.id !== "all")
    .map((chip) => ({ id: chip.id, label: chip.label }))

export const LEND_MARKET_OPTIONS = categoryOptions("lend")
export const LOOP_MARKET_OPTIONS = categoryOptions("loop")

/**
 * The Markets facets a loop belongs to, from its pool legs and its debt asset: a BTC or ETH loop when any leg is,
 * a Forex loop when every leg is a stablecoin, a Smart loop when every leg is one family.
 */
export function loopCategories(symbols: readonly string[]): MarketCategory[] {
  const families = symbols.map((symbol) => categorizeMarket(symbol))
  const categories = new Set<MarketCategory>()
  if (families.includes("btc")) categories.add("btc")
  if (families.includes("eth")) categories.add("eth")
  if (families.length > 0 && families.every((family) => family === "forex")) categories.add("forex")
  if (families.includes("utility")) categories.add("utility")
  const first = families[0]
  if (
    first &&
    families.every((family) => family === first) &&
    (first === "eth" || first === "forex" || first === "btc")
  ) {
    categories.add("smart")
  }
  return [...categories]
}

/** The DEX (AMM protocol) a CDP Spoke accepts LP positions from. */
export type BorrowMarketId =
  | "uniswap-v2"
  | "uniswap-v3"
  | "uniswap-v4"
  | "aerodrome-slipstream"
  | "balancer"
  | "curve"
  | "raydium"
  | "meteora"
  | "orca"
  | "pumpswap"

export const BORROW_MARKET_OPTIONS: ReadonlyArray<FilterOption<BorrowMarketId>> = [
  { id: "uniswap-v2", label: "Uniswap V2", brand: true, iconSrc: "/asset-icons/uni.png" },
  { id: "uniswap-v3", label: "Uniswap V3", brand: true, iconSrc: "/asset-icons/uni.png" },
  { id: "uniswap-v4", label: "Uniswap V4", brand: true, iconSrc: "/asset-icons/uni.png" },
  { id: "aerodrome-slipstream", label: "Aerodrome Slipstream", brand: true, iconSrc: "/asset-icons/aero.png" },
  // Sandbox Ethereum DEX Spokes. Like UNI and AERO above, each logo is the protocol's own token mark (BAL, CRV).
  { id: "balancer", label: "Balancer", brand: true, iconSrc: "/asset-icons/bal.png" },
  { id: "curve", label: "Curve", brand: true, iconSrc: "/asset-icons/crv.png" },
  // Solana DEXes (Sandbox Solana DEX Spokes).
  { id: "raydium", label: "Raydium", brand: true, iconSrc: "/asset-icons/raydium.png" },
  { id: "meteora", label: "Meteora", brand: true, iconSrc: "/asset-icons/meteora.png" },
  { id: "orca", label: "Orca", brand: true, iconSrc: "/asset-icons/orca.png" },
  { id: "pumpswap", label: "PumpSwap", brand: true, iconSrc: "/asset-icons/pumpswap.png" },
]

/**
 * The Borrow Markets filter lists every CDP Spoke the page's rows come from, by Spoke address,
 * one option per Spoke even when several share a venue. The label is the Spoke's listing name,
 * else its venue; the icon is the venue's.
 */
export function borrowSpokeOptions(
  pools: ReadonlyArray<{ spoke: string; spokeName?: string; venue?: string; dexId?: string }>,
): FilterOption[] {
  const byId = new Map<string, FilterOption>()
  for (const pool of pools) {
    const id = pool.spoke.toLowerCase()
    if (!id || byId.has(id)) continue
    const venue = borrowMarketForSpoke(pool.dexId ?? pool.venue ?? "")
    const iconSrc = BORROW_MARKET_OPTIONS.find((option) => option.id === venue)?.iconSrc
    const label = pool.spokeName?.trim() || pool.venue?.trim() || pool.spoke
    byId.set(id, { id, label, brand: true, ...(iconSrc ? { iconSrc } : {}) })
  }
  return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label, "en") || a.id.localeCompare(b.id))
}

/** The DEX market of a row, from its DEX label or Spoke id. */
export function borrowMarketForSpoke(spokeOrDex: string): BorrowMarketId | null {
  const key = spokeOrDex.toLowerCase()
  if (key.includes("raydium")) return "raydium"
  if (key.includes("meteora")) return "meteora"
  if (key.includes("orca")) return "orca"
  if (key.includes("pumpswap")) return "pumpswap"
  if (key.includes("balancer") || key.startsWith("bal-")) return "balancer"
  if (key.includes("curve")) return "curve"
  if (key.includes("uni")) return /v\s*4/.test(key) ? "uniswap-v4" : /v\s*2/.test(key) ? "uniswap-v2" : "uniswap-v3"
  if (key.includes("aero") || key.includes("slipstream")) return "aerodrome-slipstream"
  return null
}

const SANDBOX_ONLY_VENUES: ReadonlySet<BorrowMarketId> = new Set(["balancer", "curve", "raydium", "meteora", "orca", "pumpswap"])

/** True for a venue the Sandbox simulates and no Avana contract integrates (contracts/src/integrations). */
export function isSandboxOnlyVenue(spokeOrDex: string): boolean {
  if (/aerodrome basic/i.test(spokeOrDex)) return true
  const venue = borrowMarketForSpoke(spokeOrDex)
  return venue !== null && SANDBOX_ONLY_VENUES.has(venue)
}

// ----- Assets ----------------------------------------------------------------

export type AssetTabId = "all" | "stable" | "eth" | "btc" | "other"

export const ASSET_TABS: ReadonlyArray<{ id: AssetTabId; label: string }> = [
  { id: "all", label: "All" },
  { id: "stable", label: "Stablecoins" },
  { id: "eth", label: "ETH" },
  { id: "btc", label: "BTC" },
  { id: "other", label: "Other" },
]

export function assetTabFor(symbol: string): Exclude<AssetTabId, "all"> {
  const family = categorizeMarket(symbol)
  if (family === "forex") return "stable"
  if (family === "eth" || family === "btc") return family
  return "other"
}

export type AssetOption = { symbol: string; name: string; tab: Exclude<AssetTabId, "all"> }

/** One option per symbol (case-insensitive), sorted by name then symbol. */
export function buildAssetOptions(entries: ReadonlyArray<{ symbol: string; name?: string }>): AssetOption[] {
  const bySymbol = new Map<string, AssetOption>()
  for (const entry of entries) {
    const key = entry.symbol.trim().toUpperCase()
    if (!key || bySymbol.has(key)) continue
    // A "name" that is just the symbol again is no name at all.
    const given = entry.name?.trim()
    const name = (given && given.toUpperCase() !== key ? given : undefined) ?? tokenDisplayName(key) ?? entry.symbol
    bySymbol.set(key, { symbol: entry.symbol.trim(), name, tab: assetTabFor(key) })
  }
  return [...bySymbol.values()].sort(
    (a, b) => a.name.localeCompare(b.name, "en") || a.symbol.localeCompare(b.symbol, "en"),
  )
}

// ----- Matching --------------------------------------------------------------

export type FacetId = "chains" | "hubs" | "markets" | "assets"

export type FilterableItem = {
  chains: readonly string[]
  /** The row's Hub address ("" when unknown) and its label. */
  hub: string
  hubLabel?: string
  markets: readonly string[]
  /** Uppercase token symbols. */
  assets: readonly string[]
}

export type MarketFilterState = Record<FacetId, readonly string[]>

export const EMPTY_MARKET_FILTERS: MarketFilterState = { chains: [], hubs: [], markets: [], assets: [] }

function itemValues(item: FilterableItem, facet: FacetId): readonly string[] {
  if (facet === "hubs") return [item.hub]
  if (facet === "assets") return item.assets
  return item[facet]
}

function facetSelection(state: MarketFilterState, facet: FacetId): readonly string[] {
  return facet === "assets" ? state.assets.map((symbol) => symbol.toUpperCase()) : state[facet]
}

export function matchesMarketFilters(item: FilterableItem, state: MarketFilterState, skip?: FacetId): boolean {
  return (["chains", "hubs", "markets", "assets"] as const).every((facet) => {
    if (facet === skip) return true
    const selected = facetSelection(state, facet)
    if (selected.length === 0) return true
    const values = itemValues(item, facet)
    return selected.some((id) => values.includes(id))
  })
}

/** Per-option counts for one facet, honouring every OTHER active facet (classic faceted search). */
export function facetCounts(
  items: readonly FilterableItem[],
  state: MarketFilterState,
  facet: FacetId,
): Map<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    if (!matchesMarketFilters(item, state, facet)) continue
    for (const value of new Set(itemValues(item, facet))) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  return counts
}

export function activeFilterCount(state: MarketFilterState): number {
  return state.chains.length + state.hubs.length + state.markets.length + state.assets.length
}

// ----- Row adapters ----------------------------------------------------------

export function lendFilterItem(row: {
  symbol: string
  hub: string
  hubLabel?: string
  chainId?: number
}): FilterableItem {
  const { symbol } = row
  const chain = chainFilterId(row.chainId)
  return {
    chains: chain ? [chain] : row.chainId ? [] : MARKET_CHAINS,
    hub: row.hub,
    ...(row.hubLabel ? { hubLabel: row.hubLabel } : {}),
    markets: [categorizeMarket(symbol)],
    assets: [symbol.toUpperCase()],
  }
}

/** A Loop row: the pool's legs ("USDC / USDT") and the debt asset. */
export function loopFilterItem(row: {
  protocol: string
  asset: string
  hub?: string
  hubLabel?: string
  chainId?: number
}): FilterableItem {
  const legs = row.protocol
    .split("/")
    .map((leg) => leg.trim())
    .filter(Boolean)
  const symbols = [...new Set([...legs, row.asset.trim()].map((symbol) => symbol.toUpperCase()))]
  const chain = chainFilterId(row.chainId)
  return {
    chains: chain ? [chain] : row.chainId ? [] : MARKET_CHAINS,
    hub: row.hub ?? "",
    ...(row.hubLabel ? { hubLabel: row.hubLabel } : {}),
    markets: loopCategories(symbols),
    assets: symbols,
  }
}

/** Every token in a pool: the two display legs plus any extra constituents of 3+ token pools. */
export function borrowPoolSymbols(pool: {
  visuals: ReadonlyArray<{ symbol: string }>
  constituents?: ReadonlyArray<{ symbol: string }>
}): string[] {
  const seen = new Set<string>()
  const symbols: string[] = []
  for (const { symbol } of [...pool.visuals, ...(pool.constituents ?? [])]) {
    const key = symbol.trim().toUpperCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    symbols.push(symbol.trim())
  }
  return symbols
}

export function borrowPoolFilterItem(pool: {
  spoke: string
  chain?: string
  hubId?: string
  hubLabel?: string
  dexId?: string
  visuals: ReadonlyArray<{ symbol: string }>
  constituents?: ReadonlyArray<{ symbol: string }>
}): FilterableItem {
  const symbols = borrowPoolSymbols(pool)
  const chain = CHAIN_OPTIONS.find((option) => option.label === pool.chain)?.id
  return {
    chains: chain ? [chain] : !pool.chain || pool.chain === "—" ? MARKET_CHAINS : [],
    hub: pool.hubId ?? "",
    ...(pool.hubLabel ? { hubLabel: pool.hubLabel } : {}),
    // The row's Spoke, the id `borrowSpokeOptions` lists it under.
    markets: pool.spoke ? [pool.spoke.toLowerCase()] : [],
    assets: symbols.map((symbol) => symbol.toUpperCase()),
  }
}
