/**
 * Serves the market-data read API from a static market snapshot bundled with the build
 * (sandbox/app/lib/sandbox-data/snapshot/). Works on the server (RSC hydration) and in
 * the browser; each market's file is loaded lazily on first use.
 *
 * Paths use the engine's module naming, e.g. `markets:getMarketSnapshot` or
 * `borrow/cashflow:getBreakdownForPool`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "@sandbox/app/lib/sandbox-engine/_generated/api"
import { aliasPriceRows } from "@sandbox/app/lib/sandbox-engine/priceAliases"
import { MARKET_SNAPSHOT_LOADERS } from "./snapshot/index"
import { withSandboxRiskModule } from "./risk-module"
import {
  DERIVED_LEND_MARKETS,
  SNAPSHOT_HISTORY_END,
  buildLedger,
  derivedLendFile,
  ledgerAssetFile,
  ledgerDeltasKey,
  ledgerLendFile,
  ledgerListRows,
  ledgerMultiplyFile,
  ledgerMultiplyRow,
  ledgerPoolFile,
  standaloneSpokeLine,
  tailEndingOn,
  type LedgerDeltas,
} from "./hub-spoke-ledger"
import { canonicalPriceUsd as liveTokenPriceUsd } from "@/app/lib/prices/canonical"
import { formatDetailTokenAmount } from "@sandbox/app/lib/detail-page/transaction-display"
import { canonicalTokenSymbolOrUpper } from "@sandbox/app/lib/tokens/canonical-symbol"
import {
  scalePoolHeroSeries,
  withSandboxPoolFeeApr,
  withSandboxPoolQuickStats,
} from "./pool-fee-aprs"

export type MarketScope = "asset" | "pool" | "lend" | "multiply"
type Args = Record<string, any>

const HERO_FN: Record<string, MarketScope> = {
  "markets.getAssetHeroSeries": "asset",
  "markets.getPoolHeroSeries": "pool",
  "markets.getLendHeroSeries": "lend",
  "markets.getMultiplyHeroSeries": "multiply",
}

/** Days kept for each hero range: the range's series is the tail of ALL with this many points. */
const RANGE_POINTS: Record<string, number> = { "1D": 2, "1W": 8, "1M": 31, "3M": 91, "1Y": 366 }

/** Which scope(s) hold a per-market query, and the arg that carries the slug. */
const PER_MARKET: Record<string, { scopes: MarketScope[]; slugArg: string }> = {}
const register = (scopes: MarketScope[], fns: string[], slugArg = "slug") => {
  for (const fn of fns) PER_MARKET[fn] = { scopes, slugArg }
}
register(
  ["asset"],
  [
    "detailHydration.getBorrowAssetDetail",
    "markets.getSupplyBorrow",
    "borrow.cashflow.getBreakdownForAsset",
    "allocation.getForAsset",
    "borrow.interestRateModel.getInterestRateModel",
  ],
)
register(["asset"], ["contractAddresses.listAssetAddresses"], "assetSlug")
register(["pool"], ["detailHydration.getBorrowPoolDetail", "borrow.cashflow.getBreakdownForPool"])
register(["pool"], ["borrow.poolBorrowables.getPoolBorrowables", "contractAddresses.listPoolAddresses"], "poolSlug")
register(
  ["asset", "pool"],
  [
    "borrow.markets.getMarket",
    "borrow.content.getContent",
    "borrow.riskAssessment.getRisk",
    "borrow.riskParameters.getRiskParameters",
    "borrow.liquidationRisk.getLiquidationRisk",
  ],
)
register(
  ["lend"],
  [
    "detailHydration.getLendDetail",
    "markets.getLendSupplyBorrow",
    "lend.cashflow.getBreakdown",
    "lend.markets.getMarket",
    "lend.content.getContent",
    "lend.riskAssessment.getRisk",
    "lend.riskParameters.getRiskParameters",
    "lend.interestRateModel.getInterestRateModel",
  ],
)
register(["lend"], ["contractAddresses.listLendAddresses"], "marketSlug")
register(
  ["multiply"],
  [
    "detailHydration.getMultiplyDetail",
    "markets.getMultiplySupplyBorrow",
    "multiply.cashflow.getBreakdown",
    "multiply.markets.getMarket",
    "multiply.content.getContent",
    "multiply.riskAssessment.getRisk",
    "multiply.riskParameters.getRiskParameters",
    "multiply.liquidationRisk.getLiquidationRisk",
  ],
)
register(["multiply"], ["contractAddresses.listMultiplyAddresses"], "marketSlug")

const GLOBAL_FNS = new Set([
  "markets.listMarketSnapshots",
  "markets.listBorrowMarketSnapshots",
  "markets.listLendMarketSnapshots",
  "markets.listMultiplyMarketSnapshots",
  "prices.getPriceSnapshot",
  "prices.getPriceStatus",
  "fx.getFxRates",
  "liquidity.listDeltaSnapshot",
  "multiply.tokenParameters.listTokens",
])

/** The Borrow and Lend lists are parts of the whole list, which the file holds once (they were half of its size). */
const LIST_SCOPES: Record<string, readonly MarketScope[]> = {
  "markets.listBorrowMarketSnapshots": ["pool", "asset"],
  "markets.listLendMarketSnapshots": ["lend"],
}

let rawGlobalsPromise: Promise<Record<string, any>> | null = null
function loadRawGlobals() {
  rawGlobalsPromise ??= import("./snapshot/globals.json").then((m: any) => m.default ?? m)
  return rawGlobalsPromise
}

/**
 * What the visitor's own actions moved, by market slug (N3). Empty on the server and until the browser's engine
 * reports them (`sandbox-runtime/client.ts`); every ledger read below carries them, so the Hub, its Spokes and the Loop
 * markets move together on every page.
 */
let ledgerDeltas: LedgerDeltas = new Map()
let ledgerDeltasSignature = ""

/** Sets the visitor's own deltas; true when they changed (the reads derived from the ledger are then rebuilt). */
export function setSnapshotLedgerDeltas(deltas: LedgerDeltas): boolean {
  const signature = ledgerDeltasKey(deltas)
  if (signature === ledgerDeltasSignature) return false
  ledgerDeltas = deltas
  ledgerDeltasSignature = signature
  globalsPromise = null
  marketCache.clear()
  return true
}

/** The captured market list's Hub / Spoke ledger (`hub-spoke-ledger`). */
async function loadLedger() {
  return buildLedger((await loadRawGlobals())["markets.listMarketSnapshots"] ?? [], ledgerDeltas)
}

/**
 * The captured market list as the server serves it, before the visitor's own deltas: the rows the Earn page starts
 * from before it adds the visitor's deposits (`withOwnDeposits`), so Ask AI's Earn totals are the page's.
 */
export async function capturedMarketList(): Promise<any[]> {
  return ledgerListRows((await loadRawGlobals())["markets.listMarketSnapshots"] ?? [], new Map())
}

let globalsPromise: Promise<Record<string, any>> | null = null
/** The global reads, the market list on the Hub / Spoke ledger (DAI and crvUSD Earn markets included). */
function loadGlobals() {
  const deltas = ledgerDeltas
  globalsPromise ??= loadRawGlobals().then((raw) => {
    const ledger = buildLedger(raw["markets.listMarketSnapshots"] ?? [], deltas)
    return {
      ...raw,
      "markets.listMarketSnapshots": ledgerListRows(raw["markets.listMarketSnapshots"] ?? [], deltas),
      // Each Loop market carries its Loop Spoke's utilization (borrowed ÷ draw cap), the Loop list's Utilization column
      // (Josue, 22 Dec), the same figure as its Spoke's row in the Hub asset's Spoke distribution.
      "markets.listMultiplyMarketSnapshots": (raw["markets.listMultiplyMarketSnapshots"] ?? []).map((row: any) => {
        const loop = ledger.loops.get(row?.slug)
        const spoke = loop && ledger.loopSpokes.get(loop.hubSlug)?.find((line) => line.spokeKey === loop.spokeKey)
        const own = ledgerMultiplyRow(row, ledger, deltas.get(row?.slug))
        return spoke ? { ...own, spokeUtilizationPct: spoke.utilizationPct } : own
      }),
    }
  })
  return globalsPromise
}

/** Every Earn market's last 24 daily supply APYs, in one 21 KB file (scripts/build-sandbox-lend-tails.mjs). */
export const LEND_APY_TAILS = "markets.getLendApyTails"
let lendTailsPromise: Promise<Record<string, Array<{ t: string; v: number }>>> | null = null
function loadLendTails() {
  lendTailsPromise ??= import("./snapshot/lend-apy-tails.json").then((m: any) => {
    const tails = { ...(m.default ?? m) }
    // A derived Earn market (DAI, crvUSD) reads its template's supply APY, as its rate figures do.
    for (const [slug, spec] of Object.entries(DERIVED_LEND_MARKETS)) tails[slug] ??= tails[spec.from]
    return tails
  })
  return lendTailsPromise
}

/** The tails, each ending on the supply APY its Earn row shows (its Hub's Aave curve, `hub-spoke-ledger`). */
async function ledgerLendTails() {
  const [tails, globals] = await Promise.all([loadLendTails(), loadGlobals()])
  const out = { ...tails }
  for (const row of globals["markets.listMarketSnapshots"] ?? []) {
    if (row?.scope !== "lend" || !Array.isArray(out[row.slug]) || typeof row.supplyApyPct !== "number") continue
    out[row.slug] = tailEndingOn(out[row.slug]!, row.supplyApyPct)
  }
  return out
}

const rawMarketCache = new Map<string, Promise<Record<string, any> | null>>()
function loadRawMarket(scope: MarketScope, slug: string): Promise<Record<string, any> | null> {
  const key = `${scope}/${slug}`
  let hit = rawMarketCache.get(key)
  if (!hit) {
    const loader = MARKET_SNAPSHOT_LOADERS[`${scope}/${slug.replaceAll(":", "__")}`]
    if (!loader) return Promise.resolve(null)
    hit = loader().then(
      (m: any) => m.default ?? m,
      () => null,
    )
    rawMarketCache.set(key, hit)
  }
  return hit
}

/**
 * A market's file on the Hub / Spoke ledger: a Spoke asset at its own line (its borrowed, draw cap and utilization) and
 * its Hub's rate, a Hub market at its size and rate, a derived Earn market (DAI, crvUSD) from its template, a collateral
 * pool and a Loop market at their debts' Hub rates × their premiums.
 */
async function ledgerMarket(scope: MarketScope, slug: string): Promise<Record<string, any> | null> {
  if (scope === "lend") {
    const derived = DERIVED_LEND_MARKETS[slug]
    const own = derived ? null : await loadRawMarket(scope, slug)
    const ledger = await loadLedger()
    if (derived) {
      const template = await loadRawMarket("lend", derived.from)
      return template ? derivedLendFile(template, slug, ledger.hubs.get(slug)) : null
    }
    return own ? ledgerLendFile(own, ledger.hubs.get(slug)) : null
  }
  const raw = await loadRawMarket(scope, slug)
  if (!raw) return raw
  const ledger = await loadLedger()
  if (scope === "pool") return ledgerPoolFile(raw, ledger)
  if (scope === "multiply") return ledgerMultiplyFile(raw, ledger, ledgerDeltas.get(slug))
  if (scope !== "asset") return raw
  const line = ledger.spokes.get(slug)
  if (!line) return raw
  return ledgerAssetFile(raw, line, ledger)
}

/** The activity lists of a per-market file: its own and its detail read's. */
const DETAIL_READS_WITH_ACTIVITY = [
  "detailHydration.getBorrowPoolDetail",
  "detailHydration.getBorrowAssetDetail",
  "detailHydration.getLendDetail",
  "detailHydration.getMultiplyDetail",
] as const

const tokenAmount = (label: unknown) => {
  const value = typeof label === "string" ? Number(label.replace(/[,\s]/g, "")) : Number.NaN
  return Number.isFinite(value) && value > 0 ? value : null
}

/**
 * A market's activity at its tokens' prices. The captured rows priced cbBTC, cbETH, rETH, weETH and GNO at $1: a
 * $14.57K cbBTC / WETH withdrawal read "7,285.33 CBBTC", $344.5M at cbBTC's price on a $66.1M pool (B12, 23 Dec QA).
 * A token amount whose value at the token's price is out of scale with the row's USD is redone from that USD (the
 * pair's other token keeps its share); every symbol is spelt as the market spells it ("CBBTC" → "cbBTC").
 */
function activityAtPrices(rows: unknown, spell: (symbol: string) => string, priceOf: (symbol: string) => number | undefined): unknown {
  if (!Array.isArray(rows)) return rows
  const spellAll = (symbol: unknown) =>
    typeof symbol === "string" ? symbol.split("/").map((part) => spell(part.trim())).join("/") : symbol
  return rows.map((row: any) => {
    if (!row || typeof row !== "object") return row
    const out = {
      ...row,
      ...(typeof row.tokenSymbol === "string" ? { tokenSymbol: spellAll(row.tokenSymbol) } : {}),
      ...(typeof row.tokenSymbolSecondary === "string" ? { tokenSymbolSecondary: spellAll(row.tokenSymbolSecondary) } : {}),
    }
    const usd = typeof row.amountUsd === "number" && row.amountUsd > 0 ? row.amountUsd : null
    if (usd == null) return out
    const pair = row.token0AmountLabel != null && row.token1AmountLabel != null && typeof row.tokenSymbolSecondary === "string"
    if (!pair) {
      const amount = tokenAmount(row.tokenAmountLabel)
      const price = typeof row.tokenSymbol === "string" ? priceOf(row.tokenSymbol) : undefined
      if (amount == null || price == null) return out
      const share = (amount * price) / usd
      if (share >= 0.1 && share <= 10) return out
      return { ...out, tokenAmountLabel: formatDetailTokenAmount(usd / price) }
    }
    const amounts = [tokenAmount(row.token0AmountLabel), tokenAmount(row.token1AmountLabel)]
    const prices = [priceOf(String(row.tokenSymbol)), priceOf(String(row.tokenSymbolSecondary))]
    const values = amounts.map((amount, i) => (amount != null && prices[i] != null ? amount * prices[i]! : null))
    // A side is in scale when it is worth some share of the row, never far more than all of it.
    const fits = values.map((value) => value != null && value >= usd * 0.05 && value <= usd * 1.5)
    if (fits[0] && fits[1]) return out
    const captured = [row.token0AmountLabel, row.token1AmountLabel]
    const labels = captured.map((label, i) => {
      if (fits[i] || prices[i] == null) return label
      // The rest of the row's USD when the other side is in scale, else half of it.
      const sideUsd = fits[1 - i] ? Math.max(0, usd - values[1 - i]!) : usd / 2
      return formatDetailTokenAmount(sideUsd / prices[i]!)
    })
    return {
      ...out,
      token0AmountLabel: labels[0],
      token1AmountLabel: labels[1],
      ...(typeof row.tokenAmountLabel === "string" ? { tokenAmountLabel: `${labels[0]} / ${labels[1]}` } : {}),
    }
  })
}

/** A per-market file's activity lists at its tokens' prices and spellings (`activityAtPrices`). */
async function withActivityAtPrices(file: Record<string, any> | null): Promise<Record<string, any> | null> {
  if (!file) return file
  const hasActivity =
    Array.isArray(file["markets.getRecentTransactions"]) ||
    DETAIL_READS_WITH_ACTIVITY.some((key) => Array.isArray(file[key]?.transactions))
  if (!hasActivity) return file
  const captured = new Map<string, number>()
  for (const row of (await loadRawGlobals())["prices.getPriceSnapshot"]?.prices ?? []) {
    if (typeof row?.symbol === "string" && typeof row.priceUsd === "number" && row.priceUsd > 0) {
      captured.set(row.symbol.toUpperCase(), row.priceUsd)
    }
  }
  const priceOf = (symbol: string) => {
    const live = liveTokenPriceUsd(symbol)
    return live !== undefined && Number.isFinite(live) && live > 0 ? live : captured.get(symbol.toUpperCase())
  }
  // The market's own spelling of its tokens: its name's ("cbBTC / WETH", "USDC / NVDAc") and its symbol.
  const market = file["markets.getMarketSnapshot"] ?? DETAIL_READS_WITH_ACTIVITY.map((key) => file[key]?.snapshot).find(Boolean)
  const spellings = new Map<string, string>()
  for (const part of [market?.name, market?.symbol].flatMap((text) => (typeof text === "string" ? text.split("/") : []))) {
    const token = part.trim()
    if (token && !spellings.has(token.toUpperCase())) spellings.set(token.toUpperCase(), token)
  }
  const spell = (symbol: string) => spellings.get(symbol.toUpperCase()) ?? canonicalTokenSymbolOrUpper(symbol)
  const out: Record<string, any> = { ...file }
  if (Array.isArray(file["markets.getRecentTransactions"])) {
    out["markets.getRecentTransactions"] = activityAtPrices(file["markets.getRecentTransactions"], spell, priceOf)
  }
  for (const key of DETAIL_READS_WITH_ACTIVITY) {
    if (Array.isArray(file[key]?.transactions)) {
      out[key] = { ...file[key], transactions: activityAtPrices(file[key].transactions, spell, priceOf) }
    }
  }
  return out
}

const marketCache = new Map<string, Promise<Record<string, any> | null>>()
function loadMarket(scope: MarketScope, slug: string): Promise<Record<string, any> | null> {
  const key = `${scope}/${slug}`
  let hit = marketCache.get(key)
  if (!hit) {
    hit = ledgerMarket(scope, slug).then(withActivityAtPrices).catch(() => null)
    marketCache.set(key, hit)
  }
  return hit
}

/**
 * Captured quotes carry their capture time, which every price reader would treat as stale.
 * Server renders use them as the opening quotes (the browser engine then refreshes them live),
 * so they are stamped as current. WETH reads ETH's quote, as in the engine.
 */
function restampPrices(key: string, value: any) {
  if (!value) return value
  const now = Date.now()
  if (key === "prices.getPriceStatus") return { ...value, updatedAt: now, checkedAt: now }
  // The live quote where the app has one (the server's price seed, the browser's oracle): a token reads one price on
  // every surface, and the Earn list's token amounts are its USD over that price (ETH was $1,651 here, $1,472 beside it).
  const live = (symbol: unknown) => {
    const price = typeof symbol === "string" ? liveTokenPriceUsd(symbol) : undefined
    return price !== undefined && Number.isFinite(price) && price > 0 ? price : undefined
  }
  return {
    ...value,
    prices: aliasPriceRows<any>(value.prices ?? []).map((row: any) => ({
      ...row,
      priceUsd: live(row.symbol) ?? row.priceUsd,
      updatedAt: now,
      status: "fresh",
    })),
    status: { ...value.status, updatedAt: now },
  }
}

/**
 * The development deployment's daily-stats job stopped on this day; every later point just
 * repeats the last value (820 of 988 chart series end in that flat run). Served history is cut
 * here and re-dated so the last real day lands on today; captured activity lists are re-dated so
 * their newest entry is recent. All series share the cut, so charts on one page stay aligned.
 */
const HISTORY_END = SNAPSHOT_HISTORY_END
const HISTORY_END_MS = Date.parse(`${HISTORY_END}T00:00:00Z`)

function dayOffsetMs(now = Date.now()) {
  const today = Date.parse(new Date(now).toISOString().slice(0, 10) + "T00:00:00Z")
  return Math.max(0, today - HISTORY_END_MS)
}

const isDay = (t: unknown): t is string => typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t)
const shiftDay = (t: string, offsetMs: number) =>
  new Date(Date.parse(`${t}T00:00:00Z`) + offsetMs).toISOString().slice(0, 10)

/** Cut daily `{ t, v }` series at HISTORY_END and re-date them; re-date activity lists. */
function reanchor(value: any, offsetMs: number): any {
  if (Array.isArray(value)) {
    const first = value[0]
    if (
      first &&
      typeof first === "object" &&
      isDay(first.t) &&
      "v" in first &&
      value.length > 2 &&
      value[1]?.t !== first.t
    ) {
      const monthly = value.length > 1 && isDay(value[1].t) && value[1].t.slice(8) === "01" && first.t.slice(8) === "01"
      if (monthly) return value
      return value.filter((p: any) => p.t <= HISTORY_END).map((p: any) => ({ ...p, t: shiftDay(p.t, offsetMs) }))
    }
    if (first && typeof first === "object" && typeof first.at === "string" && !Number.isNaN(Date.parse(first.at))) {
      // Activity lists: keep the captured spacing, with the newest entry an hour ago.
      const newest = Math.max(...value.map((row: any) => Date.parse(row.at)).filter(Number.isFinite))
      const shift = Date.now() - 3_600_000 - newest
      return value.map((row: any) => ({
        ...reanchor(row, offsetMs),
        at: new Date(Date.parse(row.at) + shift).toISOString(),
      }))
    }
    return value.map((item) => reanchor(item, offsetMs))
  }
  if (value && typeof value === "object") {
    const out: Record<string, any> = {}
    for (const [key, item] of Object.entries(value)) {
      out[key] = reanchor(item, offsetMs)
    }
    return out
  }
  return value
}

/** A Hub market's split across the Spokes that borrow it, for the Earn page's Spoke distribution table. */
export const HUB_ALLOCATION = "hubAssets.allocationBySlug"

/** Umbrella's staked cover per Hub asset in the Sandbox (its markets' totals, sandbox-engine/sandbox/umbrella.ts). */
const SANDBOX_UMBRELLA_STAKED_USD: Readonly<Record<string, number>> = { gho: 25_000_000, usdc: 12_000_000, usdt: 11_000_000, eth: 7_000_000 }

/** One row of the Spoke distribution table: a Borrow Spoke, a Loop Spoke, or Umbrella (`hubAssets.allocationBySlug`). */
type AllocationRow = {
  spoke: string
  name?: string
  slug?: string
  kind: "cdp" | "umbrella"
  owedUsd: number
  headroomUsd: number
  drawCapUsd?: number
  utilizationPct?: number
  loop?: boolean
  loopMarkets?: string[]
  stakedUsd?: number
  /** The Hub's borrowing through Spokes no Borrow page lists (a Hub no Spoke asset row draws). */
  other?: boolean
}

/**
 * A Hub asset's split by Spoke, from the Sandbox ledger: each Borrow Spoke's line, each Loop Spoke's (its loops named),
 * and Umbrella's staked cover. Borrowed rows add up to the Hub's borrowed; the idle figure is the Hub's own.
 */
async function sandboxHubAllocation(slug: unknown) {
  if (typeof slug !== "string") return null
  const raw = (await loadRawGlobals())["markets.listMarketSnapshots"] ?? []
  const ledger = await loadLedger()
  const spokeNames = new Map<string, string>()
  for (const row of raw) {
    if (row?.scope === "pool" && typeof row.spokeId === "string" && typeof row.venueLabel === "string" && !spokeNames.has(row.spokeId)) {
      spokeNames.set(row.spokeId, row.venueLabel.replace(/\s+LPs?$/i, "").trim())
    }
  }
  const assetRows = new Map<string, any>(raw.filter((row: any) => row?.scope === "asset").map((row: any) => [row.slug, row]))
  const rows: AllocationRow[] = []
  for (const [assetSlug, line] of ledger.spokes) {
    // A Solana Spoke is priced at the token's rate but never lends from this (Ethereum) Hub.
    if (line.hubSlug !== slug || line.offHub) continue
    const spokeId = String(assetRows.get(assetSlug)?.spokeId ?? assetSlug.split(":")[0])
    const name = spokeNames.get(spokeId)
    rows.push({
      spoke: spokeId,
      ...(name ? { name } : {}),
      slug: assetSlug,
      kind: "cdp",
      owedUsd: line.borrowedUsd,
      headroomUsd: line.availableUsd,
      drawCapUsd: line.suppliedUsd,
      utilizationPct: line.utilizationPct,
    })
  }
  for (const line of ledger.loopSpokes.get(slug) ?? []) {
    rows.push({
      spoke: line.spokeKey,
      name: line.spokeName,
      kind: "cdp",
      owedUsd: line.borrowedUsd,
      headroomUsd: line.availableUsd,
      drawCapUsd: line.drawCapUsd,
      utilizationPct: line.utilizationPct,
      loop: true,
      loopMarkets: line.pairLabels,
    })
  }
  if (rows.length === 0) {
    // A Hub no Spoke asset row draws still lends (BAL, TSLA). No Borrow Spoke lists the asset, so its borrowed is not
    // named after one ("borrowed through Balancer Weighted", whose Borrow page offers no BAL: E5, 23 Dec QA): it reads
    // as the Hub's other Spokes, off the Borrow list.
    const hubFigures = ledger.hubs.get(slug)
    const line = hubFigures ? standaloneSpokeLine(hubFigures) : null
    if (line) {
      rows.push({
        spoke: `other:${slug}`,
        other: true,
        kind: "cdp",
        owedUsd: line.borrowedUsd,
        headroomUsd: line.availableUsd,
        drawCapUsd: line.drawCapUsd,
        utilizationPct: line.utilizationPct,
      })
    }
  }
  if (rows.length === 0) return null
  const staked = SANDBOX_UMBRELLA_STAKED_USD[slug]
  if (staked) rows.push({ spoke: "umbrella", name: "Umbrella", kind: "umbrella", owedUsd: 0, headroomUsd: 0, stakedUsd: staked })
  const hub = (await loadGlobals())["markets.listMarketSnapshots"].find((row: any) => row?.scope === "lend" && row.slug === slug)
  const idleUsd = typeof hub?.availableUsd === "number" ? hub.availableUsd : 0
  return { rows, idleUsd }
}

/** A Loop market's debt Spoke in the Sandbox, for the Loop page's Debt section and charts. */
export const LOOP_DEBT_SPOKE = "loop.debtSpokeBySlug"

/**
 * The Loop Spoke a Sandbox Loop market borrows through (ledger): this market's own borrowed, and the Spoke's draw cap
 * and utilization on the debt asset, the same figures as its row in the Hub asset's Spoke distribution.
 */
async function sandboxLoopDebtSpoke(slug: unknown) {
  if (typeof slug !== "string") return null
  const ledger = await loadLedger()
  const loop = ledger.loops.get(slug)
  if (!loop) return null
  const spoke = ledger.loopSpokes.get(loop.hubSlug)?.find((line) => line.spokeKey === loop.spokeKey)
  if (!spoke) return null
  return {
    name: spoke.spokeName,
    loopBorrowedUsd: loop.borrowedUsd,
    borrowedUsd: spoke.borrowedUsd,
    drawCapUsd: spoke.drawCapUsd,
    utilizationPct: spoke.utilizationPct,
    loopMarkets: spoke.pairLabels,
  }
}

/** Backend path (`a/b:fn`) → snapshot key (`a.b.fn`). */
export function snapshotKey(path: string) {
  return path.replace(/[/:]/g, ".")
}

export function isSnapshotPath(path: string) {
  const key = snapshotKey(path)
  return (
    key === HUB_ALLOCATION ||
    key === LOOP_DEBT_SPOKE ||
    GLOBAL_FNS.has(key) ||
    key === LEND_APY_TAILS ||
    key in HERO_FN ||
    key in PER_MARKET ||
    key === "markets.getMarketSnapshot" ||
    key === "markets.getQuickStats" ||
    key === "markets.getRecentTransactions" ||
    key === "borrow.riskParameters.getRiskParametersForSlugs"
  )
}

async function perMarket(fn: string, scopes: MarketScope[], slug: string) {
  for (const scope of scopes) {
    const market = await loadMarket(scope, slug)
    if (market && fn in market) return market[fn]
  }
  return null
}

async function resolveRaw(path: string, args: Args = {}): Promise<any> {
  const key = snapshotKey(path)
  // FX rates move daily; the captured ones are months old. Returning nothing makes the client use
  // its live /api/fx-rates feed instead of overriding it with stale rates.
  if (key === "fx.getFxRates") return null
  if (GLOBAL_FNS.has(key)) {
    const globals = await loadGlobals()
    const scopes = LIST_SCOPES[key]
    if (scopes) return globals["markets.listMarketSnapshots"].filter((row: any) => scopes.includes(row.scope))
    const value = globals[key] ?? null
    return key === "prices.getPriceSnapshot" || key === "prices.getPriceStatus" ? restampPrices(key, value) : value
  }

  if (key === LEND_APY_TAILS) return ledgerLendTails()
  if (key === HUB_ALLOCATION) return sandboxHubAllocation(args.slug)
  if (key === LOOP_DEBT_SPOKE) return sandboxLoopDebtSpoke(args.slug)

  const heroScope = HERO_FN[key]
  if (heroScope) {
    const series = (await loadMarket(heroScope, args.slug))?.hero?.[args.metric]
    if (!series) return null
    const keep = RANGE_POINTS[args.range]
    const points = reanchor(series.points, dayOffsetMs())
    return {
      id: `${series.idPrefix}:hero:${args.metric}:${args.range}`,
      label: series.label,
      points: keep ? points.slice(-keep) : points,
    }
  }

  if (
    key === "markets.getMarketSnapshot" ||
    key === "markets.getQuickStats" ||
    key === "markets.getRecentTransactions"
  ) {
    const value = (await loadMarket(args.scope, args.slug))?.[key] ?? null
    if (key === "markets.getRecentTransactions" && Array.isArray(value) && typeof args.limit === "number") {
      return value.slice(0, args.limit)
    }
    return key === "markets.getRecentTransactions" ? (value ?? []) : value
  }

  if (key === "borrow.riskParameters.getRiskParametersForSlugs") {
    const rows = await Promise.all(
      (args.slugs as string[]).map(async (slug) => {
        const row = await perMarket("borrow.riskParameters.getRiskParameters", ["asset", "pool"], slug)
        return row ? { slug, parameters: row.parameters ?? row } : null
      }),
    )
    return rows.filter(Boolean)
  }

  const spec = PER_MARKET[key]
  if (spec) return perMarket(key, spec.scopes, args[spec.slugArg])

  throw new Error(`The sandbox snapshot does not serve ${path}`)
}

/** Resolve a snapshot-backed read. Throws for a path the snapshot does not cover. */
export async function resolveSnapshotQuery(path: string, args: Args = {}): Promise<any> {
  const key = snapshotKey(path)
  const value = await enrich(key, args, await resolveRaw(path, args))
  return key in HERO_FN ? value : reanchor(value, dayOffsetMs())
}

const DETAIL_HYDRATION = new Set([
  "detailHydration.getBorrowPoolDetail",
  "detailHydration.getBorrowAssetDetail",
  "detailHydration.getLendDetail",
])
const RISK_READS = new Set(["borrow.riskAssessment.getRisk", "lend.riskAssessment.getRisk"])

const SNAPSHOT_LISTS = new Set(["markets.listMarketSnapshots", "markets.listBorrowMarketSnapshots"])

/** The pool's snapshot row (`markets.getMarketSnapshot`), for the pair its fee APR follows. */
async function poolRow(slug: unknown) {
  return typeof slug === "string" ? ((await loadMarket("pool", slug))?.["markets.getMarketSnapshot"] ?? null) : null
}

/**
 * Pool reads at the pair's fee APR (`pool-fee-aprs`): the market lists, the pool snapshot, its Key Statistics and
 * the hero series that move with it. Other reads as they are.
 */
async function withPoolFeeAprs(key: string, args: Args, value: any): Promise<any> {
  if (!value) return value
  if (SNAPSHOT_LISTS.has(key) && Array.isArray(value)) return value.map((row) => withSandboxPoolFeeApr(row))
  if (key === "markets.getMarketSnapshot") return withSandboxPoolFeeApr(value)
  if (key === "markets.getQuickStats" && args.scope === "pool") return withSandboxPoolQuickStats(value, await poolRow(args.slug))
  if (key === "markets.getPoolHeroSeries") return scalePoolHeroSeries(value, args.metric, await poolRow(args.slug))
  if (key === "detailHydration.getBorrowPoolDetail" && value.snapshot) {
    return { ...value, snapshot: withSandboxPoolFeeApr(value.snapshot) }
  }
  return value
}

/** Fields the chain reads serve that the snapshot predates (Risk Module rows, pool Key Statistics). */
async function enrich(key: string, args: Args, raw: any): Promise<any> {
  const value = await withPoolFeeAprs(key, args, raw)
  if (DETAIL_HYDRATION.has(key)) return withSandboxRiskModule(key, value, (v) => v?.snapshot)
  if (RISK_READS.has(key) && value) {
    const scopes: MarketScope[] = key.startsWith("lend.") ? ["lend"] : ["pool", "asset"]
    for (const scope of scopes) {
      const market = await loadMarket(scope, args.slug)
      const snapshot = withSandboxPoolFeeApr(market?.["markets.getMarketSnapshot"])
      const riskParameters = market?.[scope === "lend" ? "lend.riskParameters.getRiskParameters" : "borrow.riskParameters.getRiskParameters"]
      if (snapshot?.slug) return withSandboxRiskModule(key, value, () => snapshot, () => riskParameters)
    }
  }
  return value
}

/** `ConvexHttpClient`-shaped reader for server code that hydrates detail pages. */
export const snapshotClient = {
  query<Ref extends FunctionReference>(ref: Ref, args?: FunctionArgs<Ref>): Promise<FunctionReturnType<Ref>> {
    const path = (ref as any)?.__functionPath
    if (typeof path !== "string") throw new Error("Not a sandbox function reference")
    return resolveSnapshotQuery(path, (args ?? {}) as Args)
  },
}
export type SnapshotClient = typeof snapshotClient
