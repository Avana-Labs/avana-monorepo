/**
 * Sandbox: one ledger for the Hub (Earn) and the Spokes (Borrow) that draw credit lines from it.
 *
 * The captured snapshot gave each Spoke's borrowable asset its own made-up figures: the Spokes together borrowed
 * $543.9M while the Hub lent $166.5M, the same GHO line ($21.3M credit line, 13.02M borrowed) repeated on nine Spokes,
 * and DAI and crvUSD were borrowable with no Earn market. Here the Hub is the source:
 * - every borrowable asset is a Hub market (DAI and crvUSD are derived from a captured stablecoin market);
 * - an asset's Spoke borrows add up to exactly what its Hub market lends (Hub supply × utilization);
 * - each Spoke keeps its own share of that (its captured share, repeated lines spread apart) and its own utilization,
 *   and the Spokes' room left never passes the Hub's available liquidity;
 * - a Hub market too small for the Spokes that borrow it is grown to lend at least `MIN_HUB_COVER` of their captured
 *   demand (GHO, WBTC, EURC);
 * - a Spoke line's credit line is its Borrow capacity.
 *
 * Rates, as Aave V4 prices them (Josue, 22 Dec: "we go with the hub rate", on Aave's own curves):
 * - each Hub asset runs at Aave's usage of the token (`aaveCurveOf(symbol).usagePct`): a Hub its Spokes borrow from
 *   keeps what they borrow and is sized to it (supplied = borrowed ÷ usage); any other keeps its supplied and lends
 *   that share of it. The visitor's own deposits and debt then move it;
 * - its one rate is Aave's curve at its utilization: borrow APR = curve, supply APY = usage × APR × (1 + the
 *   debt-weighted premium its borrowers pay) × (1 − fee), as Aave V4 pays the premium interest to suppliers;
 * - every Spoke drawing the asset pays that same rate (a Spoke has no curve of its own);
 * - a borrower in a market (a collateral pool, a Loop) pays it × (1 + that market's `premiumBps` ÷ 10,000).
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

import { MULTIPLY_MARKET_CATALOG } from "@sandbox/app/lib/multiply-system/catalog"
import { sandboxLoopCategory } from "@/app/lib/sandbox-mode/loop-markets"
import { aaveCurveOf, curveBorrowAprPct, curveSupplyApyPct, type AaveCurve } from "@/app/lib/rates/aave-reference"
import { parseUsdLabel } from "./risk-module"
import { earnApyFigures } from "@/app/lib/lend-system/earn-apy"

type Row = Record<string, any>

/**
 * The development deployment's daily-stats job stopped on this day: served history is cut here (`snapshot-resolver`),
 * so a series "ends" on its last point up to it.
 */
export const SNAPSHOT_HISTORY_END = "2026-09-22"

/** A borrower's rate in a market: the Hub's rate × (1 + the market's collateral risk premium), as Aave V4 charges it. */
export function withPremiumPct(hubBorrowAprPct: number, premiumBps: unknown): number {
  const bps = typeof premiumBps === "number" && Number.isFinite(premiumBps) ? Math.max(0, premiumBps) : 0
  return round4(hubBorrowAprPct * (1 + bps / 10_000))
}

/**
 * The premium (bps) borrowers pay on a Hub no Spoke on the ledger draws, by its captured risk tier (the row's old
 * `premiumBps`: stablecoins 32, blue chips 95, the rest 165): 18-26%, 22-30% and 35-45% of the rate, per market.
 */
export function standalonePremiumBps(slug: string, tierBps: unknown): number {
  const tier = num(tierBps)
  const [low, span] = tier <= 50 ? [1_800, 800] : tier <= 100 ? [2_200, 800] : [3_500, 1_000]
  return Math.round(low + span * unit(slug, "premium"))
}

/** Solana's chain id in the captured snapshot: its Spokes draw on no Ethereum Hub. */
const SOLANA_CHAIN_ID = 101

/**
 * A Spoke asset row that lends from no Ethereum Hub (a Solana Spoke's): its Hub page leaves it out, and so does every
 * list of that Hub's Spokes (Ask AI's market rows).
 */
export function isOffHubSpokeRow(row: Row | null | undefined): boolean {
  return num(row?.chainId) === SOLANA_CHAIN_ID
}

/** A Hub market lends at least this share of the captured demand of the Spokes that borrow it. */
export const MIN_HUB_COVER = 0.3

/** Earn markets the snapshot does not hold, each derived from a captured stablecoin market. */
export const DERIVED_LEND_MARKETS: Readonly<
  Record<string, { from: string; symbol: string; name: string; fromSymbol: string; fromName: string; icon: string }>
> = {
  dai: { from: "usdc", symbol: "DAI", name: "Dai Stablecoin", fromSymbol: "USDC", fromName: "USD Coin", icon: "/asset-icons/dai.png" },
  crvusd: { from: "usdt", symbol: "crvUSD", name: "Curve USD", fromSymbol: "USDT", fromName: "Tether USD", icon: "/asset-icons/crvusd.png" },
}

/** The Hub (Earn) market a Spoke asset draws from: WETH and ETH both draw on the ETH market. */
export function hubSlugOf(symbol: unknown): string {
  const upper = String(symbol ?? "").trim().toUpperCase()
  if (upper === "WETH") return "eth"
  return upper.toLowerCase().replace(/[^a-z0-9]/g, "")
}

/** A Hub (lend) asset on the ledger: its size after the visitor's own actions and its one rate. */
export type HubFigures = {
  slug: string
  symbol: string
  curve: AaveCurve
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  /** Its curve at its utilization (APR, percent): what every Spoke drawing it pays before a market's premium. */
  borrowAprPct: number
  /**
   * usage × borrow APR × (1 + the debt-weighted premium of what its Spokes and Loops owe) × (1 − fee), compounded
   * (percent): in Aave V4 the premium interest borrowers pay goes to the Hub's suppliers.
   */
  supplyApyPct: number
  /** The debt-weighted collateral risk premium (bps) of everything drawn on it. */
  premiumBps: number
  /** What that premium adds to `supplyApyPct` (percentage points): Earn's green "+X%". */
  riskPremiumApyPct: number
  /** Aave's liquidity fee on the token (percent). */
  reserveFactorPct: number
  /** The captured row's figures (a derived market's template's): what its series and amounts are scaled from. */
  captured: { suppliedUsd: number; borrowedUsd: number; utilizationPct: number; borrowAprPct: number; supplyApyPct: number }
}

export type SpokeLine = {
  hubSlug: string
  suppliedUsd: number
  borrowedUsd: number
  availableUsd: number
  utilizationPct: number
  /** Its Hub's rate (`HubFigures.borrowAprPct`). */
  borrowAprPct: number
  /** Its Hub's supply APY. */
  supplyApyPct: number
  reserveFactorPct: number
  /** Ledger figure over the captured one, for the series and amounts that move with it. */
  borrowedScale: number
  suppliedScale: number
  utilizationScale: number
  aprScale: number
  hubUtilizationPct: number
  /** Everything the Hub asset lends, every Spoke and loop: what this line's share of the Hub is taken of. */
  hubBorrowedUsd: number
  /** A Solana Spoke's line: priced at its token's Hub rate, not part of that (Ethereum) Hub's lending. */
  offHub?: boolean
  /** The Spoke the line lends through ("uni-v3-bluechip"): its collateral pools are the asset's Supported Collateral. */
  spokeId?: string
}

/** A Loop market's debt on its Hub asset: its own debt, as its Loop page shows it, and its room on its Loop Spoke. */
export type LoopLine = {
  hubSlug: string
  /** The Multiply market slug ("cbbtc-wbtc"). */
  marketSlug: string
  pairLabel: string
  debtSymbol: string
  spokeKey: string
  spokeName: string
  borrowedUsd: number
  availableUsd: number
}

/**
 * A Loop Spoke's line on one Hub asset. Loop markets borrow through their own Spokes, one per family, as on Sepolia
 * (Uniswap v4 Loop Stable / Blue-Chip / Smart): the line is every loop on that Spoke borrowing the asset.
 */
export type LoopSpokeLine = {
  hubSlug: string
  spokeKey: string
  spokeName: string
  pairLabels: string[]
  marketSlugs: string[]
  borrowedUsd: number
  availableUsd: number
  drawCapUsd: number
  utilizationPct: number
}

export const LOOP_SPOKE_NAMES = {
  stable: "Uniswap v4 Loop Stable",
  "blue-chip": "Uniswap v4 Loop Blue-Chip",
  smart: "Uniswap v4 Loop Smart",
} as const

/**
 * What the visitor's own Sandbox actions moved in one market since the session opened (USD), by market slug: a Hub
 * (Earn) market's deposits, a Spoke asset's borrows, a Loop market's debt and collateral (N3). The engine records
 * them (`marketLiquidityDeltas`); the ledger carries them into every figure derived from it.
 */
export type LedgerDelta = { borrowedDeltaUsd: number; suppliedDeltaUsd: number }
export type LedgerDeltas = ReadonlyMap<string, LedgerDelta>

const NO_DELTAS: LedgerDeltas = new Map()

/** The same deltas give the same key, so an unchanged session reuses its ledger. */
export function ledgerDeltasKey(deltas: LedgerDeltas): string {
  return [...deltas]
    .filter(([, delta]) => delta.borrowedDeltaUsd !== 0 || delta.suppliedDeltaUsd !== 0)
    .map(([slug, delta]) => `${slug}:${round2(delta.borrowedDeltaUsd)}:${round2(delta.suppliedDeltaUsd)}`)
    .sort()
    .join("|")
}

/** The debt a collateral pool row quotes, the first of these its Spoke lends (else its first asset). */
const POOL_MAIN_DEBT = ["USDC", "GHO", "USDT", "DAI"] as const

export type Ledger = {
  /** Hub (lend) slug → what the visitor's actions added to its supplied and borrowed (USD); absent when nothing. */
  hubDelta: Map<string, { suppliedUsd: number; borrowedUsd: number }>
  /** Spoke asset slug → its line. */
  spokes: Map<string, SpokeLine>
  /** Multiply market slug → its Loop debt line. */
  loops: Map<string, LoopLine>
  /** Hub slug → its Loop Spokes' lines. */
  loopSpokes: Map<string, LoopSpokeLine[]>
  /** Hub (lend) slug → its size and rate, every Earn market (DAI and crvUSD included). */
  hubs: Map<string, HubFigures>
  /** Collateral pool slug → its collateral risk premium (bps). */
  poolPremiumBps: Map<string, number>
  /** Collateral pool slug → the rate it quotes: its main debt asset's (`POOL_MAIN_DEBT`) Hub rate × its premium. */
  poolBorrowAprPct: Map<string, number>
  /**
   * Collateral pool slug → its main debt asset's Hub utilization: the Risk Module's "Hub utilization" row, as the
   * chain's reads it (services/convex `riskModule`, the Spoke's headline reserve), not the pool's own borrowed ÷ pledged.
   */
  poolHubUtilizationPct: Map<string, number>
  /** Multiply (Loop) market slug → the rate its debt pays: its debt asset's Hub rate × its premium. */
  loopBorrowAprPct: Map<string, number>
  /** Spoke id → its collateral pool rows (list rows, scope "pool"): what its assets lend against. */
  spokePools: Map<string, Row[]>
}

/** The Hub figures of a Spoke asset (by its symbol), a pool borrowable (by its Spoke asset slug) and so on. */
export function hubOfSymbol(ledger: Ledger, symbol: unknown): HubFigures | undefined {
  return ledger.hubs.get(hubSlugOf(symbol))
}

/** A deterministic number in [0, 1) per market and field. */
function unit(slug: string, field: string): number {
  let h = 2166136261
  for (const ch of `${slug}:${field}`) {
    h ^= ch.charCodeAt(0)
    h = Math.imul(h, 16777619)
  }
  h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296
}

const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback)
const round2 = (value: number) => Math.round(value * 100) / 100
const round4 = (value: number) => Math.round(value * 10_000) / 10_000

/**
 * A Hub asset's figures at `suppliedUsd` / `borrowedUsd`: its utilization and its curve's rates there, its suppliers
 * earning the premium (`premiumBps`, debt-weighted) its borrowers pay on top of the drawn rate.
 */
function hubFigures(
  slug: string,
  symbol: string,
  captured: Row,
  suppliedUsd: number,
  borrowedUsd: number,
  premiumBps = 0,
): HubFigures {
  const curve = aaveCurveOf(symbol)
  const supplied = Math.max(0, suppliedUsd)
  const borrowed = Math.max(0, Math.min(supplied, borrowedUsd))
  const utilizationPct = supplied > 0 ? (borrowed / supplied) * 100 : 0
  const exactApr = curveBorrowAprPct(curve, utilizationPct)
  const supplyApyPct = round4(curveSupplyApyPct(curve, utilizationPct, exactApr * (1 + premiumBps / 10_000)))
  return {
    slug,
    symbol,
    curve,
    suppliedUsd: supplied,
    borrowedUsd: borrowed,
    availableUsd: supplied - borrowed,
    utilizationPct,
    borrowAprPct: round4(exactApr),
    supplyApyPct,
    premiumBps,
    riskPremiumApyPct: round4(supplyApyPct - curveSupplyApyPct(curve, utilizationPct, exactApr)),
    reserveFactorPct: curve.feePct,
    captured: {
      suppliedUsd: num(captured.suppliedUsd),
      borrowedUsd: num(captured.borrowedUsd),
      utilizationPct: num(captured.utilizationPct),
      borrowAprPct: num(captured.borrowAprPct),
      supplyApyPct: num(captured.supplyApyPct),
    },
  }
}

/** A derived Earn market's row from its template's: its name and links, the template's figures. */
function derivedRow(template: Row, slug: string): Row {
  const spec = DERIVED_LEND_MARKETS[slug]!
  return {
    ...template,
    slug,
    symbol: spec.symbol,
    name: spec.name,
    description: `Deposit ${spec.symbol} to the Avana lending market.`,
    resources: [{ href: `/earn/assets/${slug}`, label: "Open market" }],
  }
}

const ledgerCache = new WeakMap<readonly Row[], Map<string, Ledger>>()

/**
 * The ledger of a captured market list (`markets.listMarketSnapshots`, every scope), with the visitor's own actions
 * (`deltas`) on top: a borrow or a loop's debt moves its Spoke line from room to borrowed and adds to the Hub's
 * borrowed; an Earn deposit adds to the Hub's supplied. Every sum the captured ledger keeps still holds.
 */
export function buildLedger(rows: readonly Row[], deltas: LedgerDeltas = NO_DELTAS): Ledger {
  const cacheKey = ledgerDeltasKey(deltas)
  const hit = ledgerCache.get(rows)?.get(cacheKey)
  if (hit) return hit
  const hubDelta = new Map<string, { suppliedUsd: number; borrowedUsd: number }>()
  const addHub = (hubSlug: string, suppliedUsd: number, borrowedUsd: number) => {
    if (suppliedUsd === 0 && borrowedUsd === 0) return
    const at = hubDelta.get(hubSlug) ?? { suppliedUsd: 0, borrowedUsd: 0 }
    hubDelta.set(hubSlug, { suppliedUsd: at.suppliedUsd + suppliedUsd, borrowedUsd: at.borrowedUsd + borrowedUsd })
  }
  /** A line's borrowed and room after the visitor's own debt: never below zero, never past the line's draw cap. */
  const moved = (borrowed: number, available: number, slug: string) => {
    const delta = Math.round(num(deltas.get(slug)?.borrowedDeltaUsd))
    const shift = Math.max(-borrowed, Math.min(available, delta))
    return { borrowed: borrowed + shift, available: available - shift, shift }
  }
  const lend = new Map<string, Row>(rows.filter((row) => row?.scope === "lend").map((row) => [row.slug, row]))
  const spokes = new Map<string, SpokeLine>()
  const loops = new Map<string, LoopLine>()
  const loopSpokes = new Map<string, LoopSpokeLine[]>()
  /** Hub slug → its size before the visitor's own actions. */
  const hubBase = new Map<string, { row: Row; symbol: string; suppliedUsd: number; borrowedUsd: number }>()
  /** The Hub row a slug reads: its own, or for a derived market its template's (renamed). */
  const hubRow = (hubSlug: string): Row | undefined => {
    const own = lend.get(hubSlug)
    if (own) return own
    const derived = DERIVED_LEND_MARKETS[hubSlug]
    const template = derived ? lend.get(derived.from) : undefined
    return template ? derivedRow(template, hubSlug) : undefined
  }

  // Loop markets' debt, by the Hub asset it is drawn from (Josue, 22 Dec: cbBTC / WBTC's $3.3M was missing from the
  // WBTC Hub). The market's own figure is kept, so its Loop page and the Hub agree.
  const loopsByHub = new Map<string, { row: Row; debt: string; pair: string; family: keyof typeof LOOP_SPOKE_NAMES }[]>()
  for (const row of rows) {
    if (row?.scope !== "multiply" || !(num(row.borrowedUsd) > 0)) continue
    const record = MULTIPLY_MARKET_CATALOG.find((entry) => entry.id === row.slug)
    if (!record) continue
    const debt = record.borrowAsset.symbol
    const collateral = record.collateralAsset.symbol
    const hub = hubSlugOf(debt)
    const entry = { row, debt, pair: `${collateral} / ${debt}`, family: sandboxLoopCategory(collateral, debt) }
    loopsByHub.set(hub, [...(loopsByHub.get(hub) ?? []), entry])
  }

  const byHub = new Map<string, Row[]>()
  /** Solana's Spoke assets: no Earn Hub is on Solana, and an Ethereum Hub never lends to them (22 Dec QA). */
  const offHubRows: Row[] = []
  for (const row of rows) {
    if (row?.scope !== "asset" || typeof row.slug !== "string") continue
    if (isOffHubSpokeRow(row)) {
      offHubRows.push(row)
      continue
    }
    const hub = hubSlugOf(row.symbol)
    byHub.set(hub, [...(byHub.get(hub) ?? []), row])
  }

  /** Spoke lines waiting for their Hub's rate, which the visitor's deltas on the whole Hub settle. */
  const pending: { slug: string; row: Row; hubSlug: string; borrowedUsd: number; availableUsd: number; offHub?: boolean }[] = []
  /** Hub slug → its lines' debt and their debt × premium (bps): the premium its suppliers earn, debt-weighted. */
  const premiumDebt = new Map<string, { debt: number; weighted: number }>()
  const addPremiumDebt = (hubSlug: string, borrowedUsd: number, premiumBps: unknown) => {
    const at = premiumDebt.get(hubSlug) ?? { debt: 0, weighted: 0 }
    premiumDebt.set(hubSlug, { debt: at.debt + borrowedUsd, weighted: at.weighted + borrowedUsd * Math.max(0, num(premiumBps)) })
  }

  for (const hubSlug of new Set([...byHub.keys(), ...loopsByHub.keys()])) {
    const derived = DERIVED_LEND_MARKETS[hubSlug]
    const hub = hubRow(hubSlug)
    if (!hub) continue
    const lines = byHub.get(hubSlug) ?? []
    // A line whose captured figures repeat an earlier one's is a copy: spread it apart, deterministically.
    const seen = new Set<string>()
    const entries = lines.map((row) => {
      const key = `${num(row.borrowedUsd)}|${num(row.suppliedUsd)}`
      const copy = seen.has(key)
      seen.add(key)
      const weight = num(row.borrowedUsd) * (copy ? 0.35 + 0.9 * unit(row.slug, "share") : 1)
      const capturedUtil = num(row.utilizationPct, 60)
      const util = Math.min(88, Math.max(40, capturedUtil + (copy ? (unit(row.slug, "util") - 0.5) * 18 : 0))) / 100
      return { row, weight, util }
    })
    const demand = entries.reduce((sum, entry) => sum + entry.weight, 0)
    const hubBorrowed = num(hub.borrowedUsd)
    // A derived market lends `MIN_HUB_COVER` of its Spokes' demand; a captured one at least that.
    const lent = demand > 0 ? (derived ? MIN_HUB_COVER * demand : Math.max(hubBorrowed, MIN_HUB_COVER * demand)) : 0
    // The Hub also lends to the Loop Spokes: their debt is added on top, so the Borrow Spokes keep their figures.
    const hubLoops = loopsByHub.get(hubSlug) ?? []
    const loopLent = hubLoops.reduce((sum, entry) => sum + num(entry.row.borrowedUsd), 0)
    if (!(lent + loopLent > 0)) continue
    // Sized at Aave's usage of the token: what its borrowers draw is kept, its deposits are what that usage needs.
    const usage = aaveCurveOf(String(hub.symbol)).usagePct / 100
    const hubAvailable = ((lent + loopLent) * (1 - usage)) / usage

    const drafts = entries.map((entry) => {
      const borrowed = demand > 0 ? (lent * entry.weight) / demand : 0
      return { ...entry, borrowed, available: (borrowed * (1 - entry.util)) / entry.util }
    })
    // A Loop Spoke runs at 55-85% of its draw cap, by market.
    const loopDrafts = hubLoops.map((entry) => {
      const borrowed = Math.round(num(entry.row.borrowedUsd))
      const util = 0.55 + 0.3 * unit(entry.row.slug, "loop-util")
      return { ...entry, borrowed, available: (borrowed * (1 - util)) / util }
    })
    // The Spokes' room left never passes the Hub's idle liquidity.
    const room =
      drafts.reduce((sum, draft) => sum + draft.available, 0) + loopDrafts.reduce((sum, draft) => sum + draft.available, 0)
    const fit = room > hubAvailable && room > 0 ? hubAvailable / room : 1
    let baseBorrowed = 0
    const bySpoke = new Map<string, LoopSpokeLine>()
    for (const loopDraft of loopDrafts) {
      baseBorrowed += loopDraft.borrowed
      const own = moved(loopDraft.borrowed, Math.round(loopDraft.available * fit), loopDraft.row.slug)
      addHub(hubSlug, 0, own.shift)
      addPremiumDebt(hubSlug, own.borrowed, loopDraft.row.premiumBps)
      const draft = { ...loopDraft, borrowed: own.borrowed }
      const availableUsd = own.available
      const spokeKey = `loop-${draft.family}`
      const spokeName = LOOP_SPOKE_NAMES[draft.family]
      loops.set(draft.row.slug, {
        hubSlug,
        marketSlug: draft.row.slug,
        pairLabel: draft.pair,
        debtSymbol: draft.debt,
        spokeKey,
        spokeName,
        borrowedUsd: draft.borrowed,
        availableUsd,
      })
      const line = bySpoke.get(spokeKey) ?? {
        hubSlug,
        spokeKey,
        spokeName,
        pairLabels: [],
        marketSlugs: [],
        borrowedUsd: 0,
        availableUsd: 0,
        drawCapUsd: 0,
        utilizationPct: 0,
      }
      line.pairLabels.push(draft.pair)
      line.marketSlugs.push(draft.row.slug)
      line.borrowedUsd += draft.borrowed
      line.availableUsd += availableUsd
      line.drawCapUsd = line.borrowedUsd + line.availableUsd
      line.utilizationPct = line.drawCapUsd > 0 ? (line.borrowedUsd / line.drawCapUsd) * 100 : 0
      bySpoke.set(spokeKey, line)
    }
    if (bySpoke.size > 0) loopSpokes.set(hubSlug, [...bySpoke.values()])
    for (const draft of drafts) {
      const borrowed = Math.round(draft.borrowed)
      baseBorrowed += borrowed
      const own = moved(borrowed, Math.round(draft.available * fit), draft.row.slug)
      addHub(hubSlug, 0, own.shift)
      // A Spoke asset's premium is its Spoke's pools' debt-weighted mean (`collateral-risk`).
      addPremiumDebt(hubSlug, own.borrowed, draft.row.premiumBps)
      pending.push({ slug: draft.row.slug, row: draft.row, hubSlug, borrowedUsd: own.borrowed, availableUsd: own.available })
    }
    // Its whole-dollar lines add up to its borrowed; its supplied is that at Aave's usage.
    hubBase.set(hubSlug, { row: hub, symbol: String(hub.symbol), suppliedUsd: Math.round(baseBorrowed / usage), borrowedUsd: baseBorrowed })
  }
  // A Hub no Spoke borrows from keeps its deposits and lends Aave's usage of them.
  const standalone = [...lend.keys(), ...Object.keys(DERIVED_LEND_MARKETS)]
  for (const slug of standalone) {
    if (hubBase.has(slug)) continue
    const row = hubRow(slug)
    if (!row) continue
    const suppliedUsd = Math.round(num(row.suppliedUsd))
    const borrowedUsd = Math.round((suppliedUsd * aaveCurveOf(String(row.symbol)).usagePct) / 100)
    hubBase.set(slug, { row, symbol: String(row.symbol), suppliedUsd, borrowedUsd })
    // Its borrowers are off the ledger, so they pay a premium by the row's risk tier, on Aave's 10-50% scale: every
    // Earn row shows its green "+X%" (Josue, 22 Dec), not only those a collateral pool or a Loop draws.
    addPremiumDebt(slug, borrowedUsd, standalonePremiumBps(slug, row.premiumBps))
  }
  // Earn deposits and withdrawals: the Hub market's own supplied.
  for (const [slug, delta] of deltas) {
    if (hubBase.has(slug)) addHub(slug, Math.round(num(delta.suppliedDeltaUsd)), 0)
  }
  // Each Hub's one rate, at its utilization after the visitor's own deposits and debt.
  const hubs = new Map<string, HubFigures>()
  for (const [slug, base] of hubBase) {
    const delta = hubDelta.get(slug)
    const owed = premiumDebt.get(slug)
    hubs.set(
      slug,
      hubFigures(
        slug,
        base.symbol,
        base.row,
        base.suppliedUsd + (delta?.suppliedUsd ?? 0),
        base.borrowedUsd + (delta?.borrowedUsd ?? 0),
        owed && owed.debt > 0 ? owed.weighted / owed.debt : 0,
      ),
    )
  }
  // A Solana Spoke line keeps its own size (repeated lines spread apart, as a Hub's are) and is priced on its token's
  // curve, the same symbol's Hub rate, without counting toward that Hub's borrowed or its premium.
  const offHubSeen = new Set<string>()
  for (const row of offHubRows) {
    const hubSlug = hubSlugOf(row.symbol)
    if (!hubs.has(hubSlug)) continue
    const key = `${hubSlug}|${num(row.borrowedUsd)}|${num(row.suppliedUsd)}`
    const copy = offHubSeen.has(key)
    offHubSeen.add(key)
    const borrowed = Math.round(num(row.borrowedUsd) * (copy ? 0.35 + 0.9 * unit(row.slug, "share") : 1))
    const util = Math.min(88, Math.max(40, num(row.utilizationPct, 60) + (copy ? (unit(row.slug, "util") - 0.5) * 18 : 0))) / 100
    const own = moved(borrowed, Math.round((borrowed * (1 - util)) / util), row.slug)
    pending.push({ slug: row.slug, row, hubSlug, borrowedUsd: own.borrowed, availableUsd: own.available, offHub: true })
  }
  // Every Spoke line pays its Hub's rate.
  for (const line of pending) {
    const hub = hubs.get(line.hubSlug)!
    const suppliedUsd = line.borrowedUsd + line.availableUsd
    const utilizationPct = suppliedUsd > 0 ? (line.borrowedUsd / suppliedUsd) * 100 : 0
    const capturedApr = num(line.row.borrowAprPct)
    const capturedBorrowed = num(line.row.borrowedUsd)
    const capturedSupplied = num(line.row.suppliedUsd)
    const capturedUtil = num(line.row.utilizationPct)
    spokes.set(line.slug, {
      hubSlug: line.hubSlug,
      suppliedUsd,
      borrowedUsd: line.borrowedUsd,
      availableUsd: line.availableUsd,
      utilizationPct,
      borrowAprPct: hub.borrowAprPct,
      supplyApyPct: hub.supplyApyPct,
      reserveFactorPct: hub.reserveFactorPct,
      borrowedScale: capturedBorrowed > 0 ? line.borrowedUsd / capturedBorrowed : 1,
      suppliedScale: capturedSupplied > 0 ? suppliedUsd / capturedSupplied : 1,
      utilizationScale: capturedUtil > 0 ? utilizationPct / capturedUtil : 1,
      aprScale: capturedApr > 0 ? hub.borrowAprPct / capturedApr : 1,
      hubUtilizationPct: hub.utilizationPct,
      // What the Hub asset lends in all, every Borrow and Loop Spoke: what this line's share of the Hub is taken of.
      hubBorrowedUsd: hub.borrowedUsd,
      ...(line.offHub ? { offHub: true } : {}),
      ...(typeof line.row.spokeId === "string" ? { spokeId: line.row.spokeId } : {}),
    })
  }
  // A collateral pool's borrowers pay its Spoke assets' Hub rates × its premium. The pool row quotes its main debt
  // asset's (a dollar: USDC, then GHO, USDT, DAI), not the cheapest: a WETH/USDC pool read WBTC's 0.30% before.
  const poolPremiumBps = new Map<string, number>()
  const poolBorrowAprPct = new Map<string, number>()
  const poolHubUtilizationPct = new Map<string, number>()
  const spokeAssets = new Map<string, Row[]>()
  const spokePools = new Map<string, Row[]>()
  for (const row of rows) {
    if (row?.scope === "asset" && typeof row.spokeId === "string") spokeAssets.set(row.spokeId, [...(spokeAssets.get(row.spokeId) ?? []), row])
    if (row?.scope === "pool" && typeof row.spokeId === "string" && typeof row.slug === "string") {
      spokePools.set(row.spokeId, [...(spokePools.get(row.spokeId) ?? []), row])
    }
  }
  for (const row of rows) {
    if (row?.scope !== "pool" || typeof row.slug !== "string") continue
    const premiumBps = num(row.premiumBps)
    poolPremiumBps.set(row.slug, premiumBps)
    const rated = (spokeAssets.get(row.spokeId) ?? [])
      .map((asset) => ({
        symbol: String(asset.symbol ?? "").toUpperCase(),
        rate: spokes.get(asset.slug)?.borrowAprPct ?? hubs.get(hubSlugOf(asset.symbol))?.borrowAprPct,
      }))
      .filter((entry): entry is { symbol: string; rate: number } => typeof entry.rate === "number")
    const main = POOL_MAIN_DEBT.map((symbol) => rated.find((entry) => entry.symbol === symbol)).find(Boolean) ?? rated[0]
    if (main) poolBorrowAprPct.set(row.slug, withPremiumPct(main.rate, premiumBps))
    const mainHub = main ? hubs.get(hubSlugOf(main.symbol)) : undefined
    if (mainHub) poolHubUtilizationPct.set(row.slug, mainHub.utilizationPct)
  }
  // A Loop market's debt pays its debt asset's Hub rate × the market's premium.
  const loopBorrowAprPct = new Map<string, number>()
  for (const row of rows) {
    if (row?.scope !== "multiply") continue
    const record = MULTIPLY_MARKET_CATALOG.find((entry) => entry.id === row.slug)
    const hub = record ? hubs.get(hubSlugOf(record.borrowAsset.symbol)) : undefined
    if (hub) loopBorrowAprPct.set(row.slug, withPremiumPct(hub.borrowAprPct, row.premiumBps))
  }
  const ledger: Ledger = {
    spokes,
    loops,
    loopSpokes,
    hubDelta,
    hubs,
    poolPremiumBps,
    poolBorrowAprPct,
    poolHubUtilizationPct,
    loopBorrowAprPct,
    spokePools,
  }
  const cached = ledgerCache.get(rows) ?? new Map<string, Ledger>()
  // Only the captured ledger and the session's latest one are kept.
  for (const key of [...cached.keys()]) if (key !== "" && key !== cacheKey) cached.delete(key)
  cached.set(cacheKey, ledger)
  ledgerCache.set(rows, cached)
  return ledger
}

/**
 * The one line of a Hub no Spoke asset row draws (BAL, TSLA, frxUSD…): its whole borrowed, at 55-85% of its draw cap,
 * its room never past the Hub's idle liquidity. The Spoke distribution showed nothing for these Hubs (R1#6, 23 Dec
 * 2026); no Borrow Spoke lists the asset, so the line is named after none of them (E5).
 */
export function standaloneSpokeLine(hub: HubFigures): {
  borrowedUsd: number
  availableUsd: number
  drawCapUsd: number
  utilizationPct: number
} | null {
  if (!(hub.borrowedUsd > 0)) return null
  const util = 0.55 + 0.3 * unit(hub.slug, "standalone-util")
  const borrowedUsd = Math.round(hub.borrowedUsd)
  const availableUsd = Math.max(0, Math.min(Math.round(hub.availableUsd), Math.round((borrowedUsd * (1 - util)) / util)))
  const drawCapUsd = borrowedUsd + availableUsd
  return { borrowedUsd, availableUsd, drawCapUsd, utilizationPct: drawCapUsd > 0 ? (borrowedUsd / drawCapUsd) * 100 : 0 }
}

/** A Spoke asset row (list row or `markets.getMarketSnapshot`) at its ledger line, at its Hub's rate. */
export function ledgerAssetRow(row: Row, line: SpokeLine | undefined): Row {
  if (!line || !row) return row
  return {
    ...row,
    suppliedUsd: line.suppliedUsd,
    tvlUsd: line.suppliedUsd,
    borrowedUsd: line.borrowedUsd,
    availableUsd: line.availableUsd,
    utilizationPct: line.utilizationPct,
    borrowAprPct: line.borrowAprPct,
    supplyApyPct: line.supplyApyPct,
    reserveFactorPct: line.reserveFactorPct,
    hubUtilizationPct: line.hubUtilizationPct,
    hubBorrowedUsd: line.hubBorrowedUsd,
    ...(typeof row.feesUsd === "number" ? { feesUsd: round2(row.feesUsd * line.borrowedScale) } : {}),
  }
}

/**
 * A Hub row with the visitor's own deposits and debt on top: supplied and borrowed move by them, idle by the
 * difference, and utilization is borrowed ÷ supplied again.
 */
export function withHubDelta(row: Row, delta: { suppliedUsd: number; borrowedUsd: number } | undefined): Row {
  if (!row || !delta || (delta.suppliedUsd === 0 && delta.borrowedUsd === 0)) return row
  const suppliedUsd = Math.max(0, num(row.suppliedUsd) + delta.suppliedUsd)
  const borrowedUsd = Math.max(0, num(row.borrowedUsd) + delta.borrowedUsd)
  return {
    ...row,
    suppliedUsd,
    ...(typeof row.tvlUsd === "number" ? { tvlUsd: Math.max(0, row.tvlUsd + delta.suppliedUsd) } : {}),
    borrowedUsd,
    availableUsd: Math.max(0, num(row.availableUsd) + delta.suppliedUsd - delta.borrowedUsd),
    ...(suppliedUsd > 0 ? { utilizationPct: (borrowedUsd / suppliedUsd) * 100 } : {}),
  }
}

/** A Hub (lend) row (list row or `markets.getMarketSnapshot`) at its ledger figures: its size, its usage, its rate. */
export function hubLedgerRow(row: Row, hub: HubFigures | undefined): Row {
  if (!row || !hub) return row
  const borrowedScale = hub.captured.borrowedUsd > 0 ? hub.borrowedUsd / hub.captured.borrowedUsd : 1
  return {
    ...row,
    suppliedUsd: hub.suppliedUsd,
    ...(typeof row.tvlUsd === "number" ? { tvlUsd: hub.suppliedUsd } : {}),
    borrowedUsd: hub.borrowedUsd,
    availableUsd: hub.availableUsd,
    utilizationPct: hub.utilizationPct,
    borrowAprPct: hub.borrowAprPct,
    supplyApyPct: hub.supplyApyPct,
    riskPremiumApyPct: hub.riskPremiumApyPct,
    reserveFactorPct: hub.reserveFactorPct,
    ...(typeof row.feesUsd === "number" ? { feesUsd: round2(row.feesUsd * borrowedScale) } : {}),
  }
}

/** A Hub (lend) row at its ledger size and rate. */
export function ledgerLendRow(row: Row, ledger: Ledger): Row {
  return hubLedgerRow(row, ledger.hubs.get(row?.slug))
}

/** A Loop (multiply) row with the visitor's own loop debt and collateral on top; its room is supplied − borrowed. */
export function ledgerLoopRow(row: Row, delta: LedgerDelta | undefined): Row {
  if (!row || !delta) return row
  const borrowed = Math.max(-num(row.borrowedUsd), Math.round(num(delta.borrowedDeltaUsd)))
  const supplied = Math.max(-num(row.suppliedUsd), Math.round(num(delta.suppliedDeltaUsd)))
  if (borrowed === 0 && supplied === 0) return row
  return {
    ...row,
    suppliedUsd: num(row.suppliedUsd) + supplied,
    ...(typeof row.tvlUsd === "number" ? { tvlUsd: row.tvlUsd + supplied } : {}),
    borrowedUsd: num(row.borrowedUsd) + borrowed,
    availableUsd: Math.max(0, num(row.availableUsd) + supplied - borrowed),
  }
}

/** A Loop (multiply) row on the ledger: the visitor's own debt and collateral, its debt at its Hub's rate × premium. */
export function ledgerMultiplyRow(row: Row, ledger: Ledger, delta: LedgerDelta | undefined): Row {
  const own = ledgerLoopRow(row, delta)
  const rate = ledger.loopBorrowAprPct.get(row?.slug)
  // Its Risk Module's "Hub utilization" is its debt asset's Hub (USDT's 70.9%), not its own borrowed ÷ deposits (57.1%).
  const line = ledger.loops.get(row?.slug)
  const hubUtilizationPct = line ? ledger.hubs.get(line.hubSlug)?.utilizationPct : undefined
  if (!own || (rate == null && hubUtilizationPct == null)) return own
  return {
    ...own,
    ...(rate != null ? { borrowAprPct: rate } : {}),
    ...(hubUtilizationPct != null ? { hubUtilizationPct } : {}),
  }
}

/**
 * A collateral pool's debt never passes this share of what its Max LTV lets its pledged LPs borrow. The captured seed
 * had 12 pools owing more than their Max LTV allows and 5 past their liquidation threshold (SOL / USDC 66% against
 * 53.5%), so "Available to borrow" read $0.00 (B10, B11, 23 Dec QA).
 */
export const POOL_MAX_LTV_USE = 0.9

/**
 * A pool's seeded debt within its Max LTV: its captured borrowed ÷ pledged where that stays under `POOL_MAX_LTV_USE` of
 * its Max LTV, else 70-88% of its Max LTV, by pool. `scale` is the factor on its borrowed, `ceilingPct` the highest
 * borrowed ÷ pledged (percent) its history may read.
 */
export function poolDebtWithinLtv(row: Row | null | undefined): { scale: number; utilizationPct: number; ceilingPct: number } {
  const supplied = num(row?.suppliedUsd)
  const borrowed = num(row?.borrowedUsd)
  const maxLtvPct = num(row?.maxLtvPct)
  const utilizationPct = supplied > 0 ? (borrowed / supplied) * 100 : 0
  if (!(maxLtvPct > 0) || !(utilizationPct > 0)) return { scale: 1, utilizationPct, ceilingPct: 100 }
  const ceilingPct = maxLtvPct * POOL_MAX_LTV_USE
  if (utilizationPct <= ceilingPct) return { scale: 1, utilizationPct, ceilingPct }
  const target = maxLtvPct * (0.7 + 0.18 * unit(String(row?.slug ?? ""), "ltv-use"))
  return { scale: target / utilizationPct, utilizationPct: target, ceilingPct }
}

/** A collateral pool's debt figures within its Max LTV; its room is what that Max LTV lets its pledged LPs still borrow. */
function poolRowWithinLtv(row: Row): Row {
  if (!row || row.scope !== "pool") return row
  const debt = poolDebtWithinLtv(row)
  const supplied = num(row.suppliedUsd)
  const borrowedUsd = Math.round(num(row.borrowedUsd) * debt.scale)
  return {
    ...row,
    borrowedUsd,
    utilizationPct: debt.utilizationPct,
    // One "available" on a pool: pledged × Max LTV − borrowed, as its Collateral section and search read it (B11).
    availableUsd: Math.max(0, Math.round((supplied * num(row.maxLtvPct)) / 100 - borrowedUsd)),
  }
}

/** A collateral pool row on the ledger: its debt within its Max LTV, its borrow rate its main debt asset's Hub rate × its premium. */
export function ledgerPoolRow(row: Row, ledger: Ledger): Row {
  const rate = ledger.poolBorrowAprPct.get(row?.slug)
  const hubUtilizationPct = ledger.poolHubUtilizationPct.get(row?.slug)
  const own = poolRowWithinLtv(row)
  if (!own || (rate == null && hubUtilizationPct == null)) return own
  return {
    ...own,
    ...(rate != null ? { borrowAprPct: rate } : {}),
    ...(hubUtilizationPct != null ? { hubUtilizationPct } : {}),
  }
}

/** The captured market list, every scope, on the ledger: Spoke lines rewritten, Hub markets sized, derived ones added. */
export function ledgerListRows(rows: readonly Row[], deltas: LedgerDeltas = NO_DELTAS): Row[] {
  const ledger = buildLedger(rows, deltas)
  const bySlug = new Map(rows.filter((row) => row?.scope === "lend").map((row) => [row.slug, row]))
  const out: Row[] = []
  for (const row of rows) {
    if (row?.scope === "asset") {
      out.push(ledgerAssetRow(row, ledger.spokes.get(row.slug)))
      continue
    }
    if (row?.scope === "pool") {
      out.push(ledgerPoolRow(row, ledger))
      continue
    }
    if (row?.scope !== "lend") {
      out.push(row?.scope === "multiply" ? ledgerMultiplyRow(row, ledger, deltas.get(row.slug)) : row)
      continue
    }
    out.push(ledgerLendRow(row, ledger))
    for (const [slug, spec] of Object.entries(DERIVED_LEND_MARKETS)) {
      if (spec.from !== row.slug || bySlug.has(slug)) continue
      out.push(hubLedgerRow(derivedRow(row, slug), ledger.hubs.get(slug)))
    }
  }
  return out
}

/** A `{ points: [{ t, v }] }` series with every value times `scale` (`cap` bounds it, for a utilization). */
function scaleSeries(series: any, scale: number, digits = 0, cap = Number.POSITIVE_INFINITY): any {
  if (!series || !Array.isArray(series.points) || scale === 1) return series
  const factor = 10 ** digits
  return {
    ...series,
    points: series.points.map((point: any) =>
      typeof point?.v === "number" ? { ...point, v: Math.min(cap, Math.round(point.v * scale * factor) / factor) } : point,
    ),
  }
}

/** The highest utilization a Hub's or a Spoke line's history reads, unless its own figure today is higher. */
const HISTORY_UTILIZATION_CEILING_PCT = 95

/**
 * How a utilization history moves to end on `target` (the captured series ended on `captured`): every point times the
 * end's factor, as before, unless that passes `ceiling`; then the points move about the end with the slope that keeps
 * the peak on the ceiling. A Hub sized up from a captured 20% to 80% read 100% for months, its borrowed above its
 * deposits (E3, 23 Dec QA).
 */
function utilizationPath(series: any, captured: number, target: number, ceiling: number): (value: number) => number {
  const top = Math.max(ceiling, target)
  if (!(captured > 0) || !Number.isFinite(target)) return (value) => Math.min(top, Math.max(0, value))
  const scale = target / captured
  const values: number[] = Array.isArray(series?.points)
    ? series.points.map((point: any) => point?.v).filter((v: unknown): v is number => typeof v === "number" && Number.isFinite(v))
    : []
  const peak = values.length > 0 ? Math.max(...values) : captured
  const slope = peak > captured && target + (peak - captured) * scale > top ? (top - target) / (peak - captured) : scale
  return (value) => Math.min(top, Math.max(0, target + (value - captured) * slope))
}

/**
 * A supplied / borrowed / utilization series set that agrees with itself: supplied times its scale, utilization along
 * `path`, and borrowed their product on each day (borrowed times its scale, never above supplied, on a day with no
 * utilization point). Keys name each series in `value` (`markets.getSupplyBorrow` and its Lend twin, the hero series).
 */
function alignedSeries(
  value: any,
  keys: { supplied: string; borrowed: string; utilization: string },
  suppliedScale: number,
  borrowedScale: number,
  pathFor: (utilization: any) => (value: number) => number,
): any {
  if (!value || typeof value !== "object") return value
  const path = pathFor(value[keys.utilization])
  const supplied = value[keys.supplied] ? scaleSeries(value[keys.supplied], suppliedScale) : undefined
  const utilization =
    value[keys.utilization] && Array.isArray(value[keys.utilization].points)
      ? {
          ...value[keys.utilization],
          points: value[keys.utilization].points.map((point: any) =>
            typeof point?.v === "number" ? { ...point, v: Math.round(path(point.v) * 100) / 100 } : point,
          ),
        }
      : value[keys.utilization]
  const suppliedOn = new Map<string, number>(
    (supplied?.points ?? []).filter((point: any) => typeof point?.v === "number").map((point: any) => [point.t, point.v]),
  )
  const utilizationOn = new Map<string, number>(
    (utilization?.points ?? []).filter((point: any) => typeof point?.v === "number").map((point: any) => [point.t, point.v]),
  )
  const borrowedSource = value[keys.borrowed]
  const borrowed =
    borrowedSource && Array.isArray(borrowedSource.points)
      ? {
          ...borrowedSource,
          points: borrowedSource.points.map((point: any) => {
            if (typeof point?.v !== "number") return point
            const day = suppliedOn.get(point.t)
            const used = utilizationOn.get(point.t)
            if (day != null && used != null) return { ...point, v: Math.round((day * used) / 100) }
            const scaled = Math.round(point.v * borrowedScale)
            return { ...point, v: day != null ? Math.min(day, scaled) : scaled }
          }),
        }
      : borrowedSource
  return {
    ...value,
    ...(supplied ? { [keys.supplied]: supplied } : {}),
    ...(borrowed ? { [keys.borrowed]: borrowed } : {}),
    ...(utilization ? { [keys.utilization]: utilization } : {}),
  }
}

const SUPPLY_BORROW_KEYS = { supplied: "supplied", borrowed: "borrowed", utilization: "utilization" } as const

/** A supply / borrow / utilization series set (`markets.getSupplyBorrow` and its Lend twin). */
function scaleSupplyBorrow(
  value: any,
  supplied: number,
  borrowed: number,
  pathFor: (utilization: any) => (value: number) => number,
): any {
  return alignedSeries(value, SUPPLY_BORROW_KEYS, supplied, borrowed, pathFor)
}

function compactUsd(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(2)}B`
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(2)}M`
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(2)}K`
  return `$${value.toFixed(2)}`
}

/** A capacity as Protocol Parameters write it ("$460.3M"). */
function capacityLabel(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e9) return `$${(value / 1e9).toFixed(1)}B`
  if (abs >= 1e6) return `$${(value / 1e6).toFixed(1)}M`
  if (abs >= 1e3) return `$${(value / 1e3).toFixed(1)}K`
  return `$${Math.round(value)}`
}

const pctLabel = (value: unknown) => `${num(value).toFixed(2)}%`

/** Key Statistics (`markets.getQuickStats`) from a market row; `only` limits the stats rewritten. */
function quickStatsFrom(stats: any, row: Row, only?: readonly string[]): any {
  if (!Array.isArray(stats)) return stats
  const values: Record<string, string> = {
    supplied: compactUsd(num(row.suppliedUsd)),
    borrowed: compactUsd(num(row.borrowedUsd)),
    available: compactUsd(num(row.availableUsd)),
    utilization: pctLabel(row.utilizationPct),
    ...(typeof row.supplyApyPct === "number" ? { supplyApy: pctLabel(row.supplyApyPct) } : {}),
    ...(typeof row.borrowAprPct === "number" ? { borrowApy: pctLabel(row.borrowAprPct) } : {}),
    ...(typeof row.reserveFactorPct === "number" ? { reserveFactor: `${row.reserveFactorPct}%` } : {}),
  }
  return stats.map((stat: any) =>
    stat?.id in values && (!only || only.includes(stat.id)) ? { ...stat, value: values[stat.id] } : stat,
  )
}

/**
 * A rate history that ends on `target`: every point times the factor that puts its last served point (the last one up
 * to `SNAPSHOT_HISTORY_END`) on it.
 */
function endOn(series: any, target: number): any {
  if (!series || !Array.isArray(series.points) || !Number.isFinite(target)) return series
  const served = series.points.filter((point: any) => typeof point?.v === "number" && !(typeof point.t === "string" && point.t > SNAPSHOT_HISTORY_END))
  const last = served.at(-1)?.v
  return typeof last === "number" && last > 0 ? scaleSeries(series, target / last, 2) : series
}

/** A daily `[{ t, v }]` tail (`markets.getLendApyTails`) that ends on `target`. */
export function tailEndingOn(points: readonly { t: string; v: number }[], target: number): { t: string; v: number }[] {
  return endOn({ points }, target).points
}

/** A Spoke line's Protocol Parameters: its Borrow capacity is its credit line. */
function assetRiskParameters(value: any, line: SpokeLine): any {
  if (!value || !Array.isArray(value.parameters)) return value
  return {
    ...value,
    parameters: value.parameters.map((parameter: any) =>
      parameter?.id === "borrowCapacity" ? { ...parameter, value: capacityLabel(line.suppliedUsd) } : parameter,
    ),
  }
}

/** Governance Activity: the latest Borrow capacity change lands on the line's credit line. */
function assetContent(value: any, line: SpokeLine): any {
  if (!value || !Array.isArray(value.changelog)) return value
  const latest = value.changelog
    .filter((entry: any) => entry?.parameter === "Borrow capacity")
    .sort((a: any, b: any) => (a.date < b.date ? 1 : -1))[0]
  if (!latest) return value
  const parse = (label: unknown) => {
    const match = typeof label === "string" ? label.replace(/[$,\s]/g, "").match(/^(\d+(?:\.\d+)?)([KMB])?$/i) : null
    return match ? Number(match[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[(match[2] ?? "").toUpperCase() as "K"] ?? 1) : null
  }
  const current = parse(latest.current)
  const previous = parse(latest.previous)
  const ratio = current && previous ? previous / current : 0.9
  return {
    ...value,
    changelog: value.changelog.map((entry: any) =>
      entry === latest
        ? { ...entry, current: capacityLabel(line.suppliedUsd), previous: capacityLabel(line.suppliedUsd * ratio) }
        : entry,
    ),
  }
}

/**
 * The interest rate model card: the Hub asset's Aave curve and its point on it (the Hub's utilization and rate). A
 * token's Hub page and every Borrow asset page of it read this one card.
 */
export function hubRateModel(value: any, hub: HubFigures): any {
  if (!value || typeof value !== "object") return value
  return {
    ...value,
    baseBorrowRatePct: hub.curve.basePct,
    slopeBelowOptimalPct: hub.curve.slopeBelowPct,
    optimalUtilizationPct: hub.curve.optimalPct,
    slopeAboveOptimalPct: hub.curve.slopeAbovePct,
    utilizationPct: hub.utilizationPct,
    borrowAprPct: hub.borrowAprPct,
  }
}

/** The asset's split by collateral pool: each pool's share at the line's size, its rate the Hub's × the pool's premium. */
function assetAllocation(value: any, line: SpokeLine, ledger: Ledger): any {
  if (!Array.isArray(value)) return value
  // The rows are the asset's own Spoke's pools. A captured file that names a pool no Spoke lists (the GHO files named
  // the Stable Spoke's pairs under every venue: /borrow/collateral/uni-v3-bluechip-usdc-usdt 404'd) or leaves one of
  // its Spoke's pools out is rebuilt from the Spoke's pools, each sized by its own borrowed (22 Dec QA).
  const pools = line.spokeId ? (ledger.spokePools.get(line.spokeId) ?? []) : []
  const own = new Set(pools.map((pool) => pool.slug))
  const listed = new Set(value.map((entry: any) => entry?.poolSlug))
  const intact = value.every((entry: any) => own.has(entry?.poolSlug)) && pools.every((pool) => listed.has(pool.slug))
  if (pools.length > 0 && !intact) {
    const weight = (pool: Row) => Math.max(0, num(pool.borrowedUsd))
    const total = pools.reduce((sum, pool) => sum + weight(pool), 0)
    return pools.map((pool) => {
      const sharePct = total > 0 ? (weight(pool) / total) * 100 : 100 / pools.length
      const premiumBps = ledger.poolPremiumBps.get(pool.slug)
      return {
        id: `${line.spokeId}:${pool.slug}`,
        poolName: String(pool.name ?? pool.symbol ?? pool.slug),
        poolSlug: pool.slug,
        venueLabel: pool.venueLabel,
        sharePct: round2(sharePct),
        utilizationPct: Math.round(num(pool.utilizationPct)),
        valueUsd: Math.round((line.borrowedUsd * sharePct) / 100),
        borrowAprPct: premiumBps != null ? withPremiumPct(line.borrowAprPct, premiumBps) : line.borrowAprPct,
      }
    })
  }
  return value.map((entry: any) => {
    const premiumBps = ledger.poolPremiumBps.get(entry?.poolSlug)
    return {
      ...entry,
      ...(typeof entry?.valueUsd === "number" ? { valueUsd: Math.round(entry.valueUsd * line.borrowedScale) } : {}),
      ...(premiumBps != null ? { borrowAprPct: withPremiumPct(line.borrowAprPct, premiumBps) } : {}),
    }
  })
}

/**
 * The Supported Collateral rows' Max LTV source (`allocationRiskParameters`, one entry per pool): each of the Spoke's
 * pools, its captured entry or one from its list row's Max LTV. The GHO files listed the Stable Spoke's pools, so every
 * Blue-Chip row read "0%".
 */
function assetAllocationRiskParameters(value: any, line: SpokeLine, ledger: Ledger): any {
  if (!Array.isArray(value)) return value
  const pools = line.spokeId ? (ledger.spokePools.get(line.spokeId) ?? []) : []
  if (pools.length === 0) return value
  return pools.map((pool) => {
    const captured = value.find((entry: any) => entry?.slug === pool.slug)
    if (captured) return captured
    return {
      slug: pool.slug,
      parameters: [
        {
          id: "collateralFactor",
          label: "Max LTV",
          value: `${num(pool.maxLtvPct).toFixed(2)}%`,
          description: "Maximum borrow power when this LP position is used as collateral.",
        },
      ],
    }
  })
}

/**
 * A Spoke asset's Risk Module premium: the range across its Spoke's collateral pools, lowest to highest, as a chain's
 * asset page reads it (services/convex riskViews `premiumMaxBps`). The asset's own figure was a debt-weighted mean
 * (28.05%) no borrower pays beside the pools' 25% and 30% (22 Dec QA, R2#3).
 */
function assetRiskRange(risk: any, line: SpokeLine, ledger: Ledger): any {
  if (!risk || typeof risk !== "object") return risk
  const pools = line.spokeId ? (ledger.spokePools.get(line.spokeId) ?? []) : []
  const premiums = pools
    .map((pool) => ledger.poolPremiumBps.get(pool.slug))
    .filter((bps): bps is number => bps != null && Number.isFinite(bps) && bps > 0)
  if (premiums.length === 0) return risk
  const min = Math.min(...premiums)
  const max = Math.max(...premiums)
  return { ...risk, premiumBps: min, premiumMaxBps: max !== min ? max : undefined }
}

/**
 * A Spoke asset's per-market file on its ledger line, at its Hub's rate. Its "Draw cap" and "Utilization" charts are
 * this Spoke's own line; its rate model card is its Hub's.
 */
export function ledgerAssetFile(file: Row, line: SpokeLine | undefined, ledger?: Ledger): Row {
  if (!file || !line) return file
  const hub = ledger?.hubs.get(line.hubSlug)
  const out: Row = { ...file }
  const snapshotKey = "markets.getMarketSnapshot"
  if (file[snapshotKey]) out[snapshotKey] = ledgerAssetRow(file[snapshotKey], line)
  const capturedUtilization = line.utilizationScale > 0 ? line.utilizationPct / line.utilizationScale : 0
  const pathFor = (series: any) =>
    utilizationPath(series, capturedUtilization, line.utilizationPct, HISTORY_UTILIZATION_CEILING_PCT)
  const sb = (value: any) => scaleSupplyBorrow(value, line.suppliedScale, line.borrowedScale, pathFor)
  if (file["markets.getSupplyBorrow"]) out["markets.getSupplyBorrow"] = sb(file["markets.getSupplyBorrow"])
  if (file["markets.getQuickStats"]) out["markets.getQuickStats"] = quickStatsFrom(file["markets.getQuickStats"], out[snapshotKey] ?? {})
  const rateModel = (value: any) =>
    hub ? hubRateModel(value, hub) : value && { ...value, utilizationPct: line.hubUtilizationPct, borrowAprPct: line.borrowAprPct }
  if (file["borrow.interestRateModel.getInterestRateModel"]) {
    out["borrow.interestRateModel.getInterestRateModel"] = rateModel(file["borrow.interestRateModel.getInterestRateModel"])
  }
  if (file["borrow.riskParameters.getRiskParameters"]) {
    out["borrow.riskParameters.getRiskParameters"] = assetRiskParameters(file["borrow.riskParameters.getRiskParameters"], line)
  }
  if (file["borrow.content.getContent"]) out["borrow.content.getContent"] = assetContent(file["borrow.content.getContent"], line)
  const allocation = (value: any) => (ledger ? assetAllocation(value, line, ledger) : value)
  if (file["allocation.getForAsset"]) out["allocation.getForAsset"] = allocation(file["allocation.getForAsset"])
  const riskRange = (value: any) => (ledger ? assetRiskRange(value, line, ledger) : value)
  if (file["borrow.riskAssessment.getRisk"]) out["borrow.riskAssessment.getRisk"] = riskRange(file["borrow.riskAssessment.getRisk"])
  const detail = file["detailHydration.getBorrowAssetDetail"]
  if (detail && typeof detail === "object") {
    out["detailHydration.getBorrowAssetDetail"] = {
      ...detail,
      ...(detail.snapshot ? { snapshot: ledgerAssetRow(detail.snapshot, line) } : {}),
      ...(detail.supplyBorrow ? { supplyBorrow: sb(detail.supplyBorrow) } : {}),
      ...(detail.interestRateModel ? { interestRateModel: rateModel(detail.interestRateModel) } : {}),
      ...(detail.riskParameters ? { riskParameters: assetRiskParameters(detail.riskParameters, line) } : {}),
      ...(detail.content ? { content: assetContent(detail.content, line) } : {}),
      ...(detail.allocation ? { allocation: allocation(detail.allocation) } : {}),
      ...(detail.risk ? { risk: riskRange(detail.risk) } : {}),
      ...(ledger && Array.isArray(detail.allocationRiskParameters)
        ? { allocationRiskParameters: assetAllocationRiskParameters(detail.allocationRiskParameters, line, ledger) }
        : {}),
    }
  }
  if (file.hero && typeof file.hero === "object") {
    out.hero = {
      // "Draw cap" and "Utilization": this Spoke's own line from the Hub (borrowed + what it can still draw) and its
      // borrowed share of it, never the Hub's totals (Josue, 22 Dec); its borrowed never above its draw cap.
      ...alignedSeries(file.hero, { supplied: "supply", borrowed: "borrow", utilization: "utilization" }, line.suppliedScale, line.borrowedScale, pathFor),
      // The borrow rate history ends on the Hub's rate.
      ...(file.hero.apy ? { apy: endOn(file.hero.apy, line.borrowAprPct) } : {}),
    }
  }
  return out
}

/**
 * A Hub (lend) per-market file at its ledger figures (`hub`: its size after the visitor's own deposits and debt, and its
 * rate): its snapshot, Key Statistics, rate model card, caps and series all end on the list's figures.
 */
export function ledgerLendFile(file: Row, hub: HubFigures | undefined): Row {
  if (!file || !hub) return file
  const out: Row = { ...file }
  const snapshotKey = "markets.getMarketSnapshot"
  const at = (row: Row) => hubLedgerRow(row, hub)
  if (file[snapshotKey]) out[snapshotKey] = at(file[snapshotKey])
  const snapshot = out[snapshotKey] ?? at(file["detailHydration.getLendDetail"]?.snapshot ?? {})
  const ratio = (now: number, was: number) => (was > 0 ? now / was : 1)
  const suppliedScale = ratio(hub.suppliedUsd, hub.captured.suppliedUsd)
  const borrowedScale = ratio(hub.borrowedUsd, hub.captured.borrowedUsd)
  const pathFor = (series: any) =>
    utilizationPath(series, hub.captured.utilizationPct, hub.utilizationPct, HISTORY_UTILIZATION_CEILING_PCT)
  const sb = (value: any) => scaleSupplyBorrow(value, suppliedScale, borrowedScale, pathFor)
  if (file["markets.getLendSupplyBorrow"]) out["markets.getLendSupplyBorrow"] = sb(file["markets.getLendSupplyBorrow"])
  if (file["markets.getQuickStats"]) out["markets.getQuickStats"] = quickStatsFrom(file["markets.getQuickStats"], snapshot)
  const capacities = (params: any) =>
    params?.parameters ? { ...params, parameters: params.parameters.map((row: any) => scaledCapacityRow(row, snapshot)) } : params
  const detail = file["detailHydration.getLendDetail"]
  if (detail && typeof detail === "object") {
    out["detailHydration.getLendDetail"] = {
      ...detail,
      ...(detail.snapshot ? { snapshot: at(detail.snapshot) } : {}),
      ...(detail.supplyBorrow ? { supplyBorrow: sb(detail.supplyBorrow) } : {}),
      ...(detail.interestRateModel ? { interestRateModel: hubRateModel(detail.interestRateModel, hub) } : {}),
      ...(detail.riskParameters ? { riskParameters: capacities(detail.riskParameters) } : {}),
      ...(detail.content ? { content: capacityChangelog(detail.content, capacities(detail.riskParameters ?? file["lend.riskParameters.getRiskParameters"])) } : {}),
      ...(detail.risk ? { risk: lendRiskAt(detail.risk, hub) } : {}),
    }
  }
  const model = file["lend.interestRateModel.getInterestRateModel"]
  if (model) out["lend.interestRateModel.getInterestRateModel"] = hubRateModel(model, hub)
  if (file["lend.riskParameters.getRiskParameters"]) {
    out["lend.riskParameters.getRiskParameters"] = capacities(file["lend.riskParameters.getRiskParameters"])
  }
  if (file["lend.content.getContent"]) {
    const params = capacities(file["lend.riskParameters.getRiskParameters"] ?? detail?.riskParameters)
    out["lend.content.getContent"] = capacityChangelog(file["lend.content.getContent"], params)
  }
  if (file.hero && typeof file.hero === "object") {
    out.hero = {
      ...alignedSeries(file.hero, { supplied: "supply", borrowed: "borrow", utilization: "utilization" }, suppliedScale, borrowedScale, pathFor),
      // The supply APY history ends on the figure the list shows.
      ...(file.hero.apy ? { apy: endOn(file.hero.apy, hub.supplyApyPct) } : {}),
    }
  }
  return out
}

/** An Earn page's Risk section at the ledger: its premium and Supply APY match the row's green "+X%" and APY. */
function lendRiskAt(risk: any, hub: HubFigures): any {
  const premiumBps = Math.round(hub.riskPremiumApyPct * 100)
  const label = `+${(premiumBps / 100).toFixed(2)}% premium`
  return {
    ...risk,
    premiumBps,
    ...(typeof risk.headline === "string" ? { headline: risk.headline.replace(/\+[\d.]+% premium/, label) } : {}),
    ...(Array.isArray(risk.metrics)
      ? { metrics: risk.metrics.map((m: any) => (m?.id === "supplyApy" ? { ...m, label: "Deposit APY", value: `${earnApyFigures(hub.supplyApyPct, hub.riskPremiumApyPct).baseApyPct.toFixed(2)}%` } : m)) }
      : {}),
  }
}

/** A borrowable's rate in a collateral pool: its Hub's rate × the pool's premium. */
function poolBorrowables(value: any, premiumBps: number, ledger: Ledger): any {
  if (!Array.isArray(value)) return value
  return value.map((entry: any) => {
    const hub = ledger.spokes.get(entry?.id)?.borrowAprPct ?? hubOfSymbol(ledger, entry?.symbol)?.borrowAprPct
    return hub != null ? { ...entry, borrowAprPct: withPremiumPct(hub, premiumBps) } : entry
  })
}

/** A collateral pool's per-market file: what each asset costs to borrow against it, and its row's lowest rate. */
export function ledgerPoolFile(file: Row, ledger: Ledger): Row {
  if (!file) return file
  const slug = file["markets.getMarketSnapshot"]?.slug ?? file["detailHydration.getBorrowPoolDetail"]?.snapshot?.slug
  const premiumBps = ledger.poolPremiumBps.get(slug)
  if (premiumBps == null) return file
  const out: Row = { ...file }
  const snapshotKey = "markets.getMarketSnapshot"
  if (file[snapshotKey]) out[snapshotKey] = ledgerPoolRow(file[snapshotKey], ledger)
  if (Array.isArray(file["markets.getQuickStats"]) && out[snapshotKey]) {
    // Its debt within its Max LTV, and its one "available": what its pledged LPs can still borrow (B11).
    out["markets.getQuickStats"] = quickStatsFrom(file["markets.getQuickStats"], out[snapshotKey], [
      "borrowApy",
      "borrowed",
      "available",
      "utilization",
    ]).map((stat: any) => (stat?.id === "available" ? { ...stat, label: "Available to borrow" } : stat))
  }
  const captured = file[snapshotKey] ?? file["detailHydration.getBorrowPoolDetail"]?.snapshot
  if (captured && file.hero && typeof file.hero === "object") {
    // Its borrowed and utilization history within its Max LTV, ending on its row's figures.
    const debt = poolDebtWithinLtv(captured)
    const capturedPct = num(captured.suppliedUsd) > 0 ? (num(captured.borrowedUsd) / num(captured.suppliedUsd)) * 100 : 0
    out.hero = alignedSeries(
      file.hero,
      { supplied: "tvl", borrowed: "borrowed", utilization: "utilization" },
      1,
      debt.scale,
      (series) => utilizationPath(series, capturedPct, debt.utilizationPct, debt.ceilingPct),
    )
  }
  const borrowablesKey = "borrow.poolBorrowables.getPoolBorrowables"
  if (file[borrowablesKey]) out[borrowablesKey] = poolBorrowables(file[borrowablesKey], premiumBps, ledger)
  const detail = file["detailHydration.getBorrowPoolDetail"]
  if (detail && typeof detail === "object") {
    out["detailHydration.getBorrowPoolDetail"] = {
      ...detail,
      ...(detail.snapshot ? { snapshot: ledgerPoolRow(detail.snapshot, ledger) } : {}),
      ...(detail.poolBorrowables ? { poolBorrowables: poolBorrowables(detail.poolBorrowables, premiumBps, ledger) } : {}),
    }
  }
  return out
}

/** A Loop (multiply) market's per-market file: its debt at its Hub's rate × its premium, its own debt moved. */
export function ledgerMultiplyFile(file: Row, ledger: Ledger, delta?: LedgerDelta): Row {
  if (!file) return file
  const out: Row = { ...file }
  const snapshotKey = "markets.getMarketSnapshot"
  if (file[snapshotKey]) out[snapshotKey] = ledgerMultiplyRow(file[snapshotKey], ledger, delta)
  if (Array.isArray(file["markets.getQuickStats"]) && out[snapshotKey]) {
    out["markets.getQuickStats"] = quickStatsFrom(file["markets.getQuickStats"], out[snapshotKey], ["borrowApy"])
  }
  const detail = file["detailHydration.getMultiplyDetail"]
  if (detail?.snapshot) {
    out["detailHydration.getMultiplyDetail"] = { ...detail, snapshot: ledgerMultiplyRow(detail.snapshot, ledger, delta) }
  }
  return out
}

/**
 * A Hub market sized up keeps under its caps: a Deposit or Borrow capacity its new size passes is raised to a quarter
 * above it (rounded up to $5M), the rest stay as captured. GHO read $63.8M deposited against a $25.0M cap, 255% used.
 */
function scaledCapacityRow(row: any, snapshot: any): any {
  const deposit = row?.id === "depositCapacity" || row?.id === "supplyCap"
  if (!deposit && row?.id !== "borrowCapacity" && row?.id !== "borrowCap") return row
  const usd = parseUsdLabel(row.value)
  const used = Number(deposit ? snapshot?.suppliedUsd : snapshot?.borrowedUsd)
  if (usd == null || !Number.isFinite(used) || used <= usd * 0.75) return row
  const next = Math.ceil(used / 0.75 / 5e6) * 5e6
  return { ...row, value: capacityUsdLabel(next) }
}

const capacityUsdLabel = (usd: number) => (usd >= 1e9 ? `$${(usd / 1e9).toFixed(1)}B` : `$${(usd / 1e6).toFixed(1)}M`)

/** Which capacity a Governance Activity row or a Protocol Parameters row names. */
function capacityKind(name: unknown): "deposit" | "borrow" | null {
  const key = String(name ?? "").trim().toLowerCase()
  if (key === "deposit capacity" || key === "supply cap" || key === "depositcapacity" || key === "supplycap") return "deposit"
  if (key === "borrow capacity" || key === "borrow cap" || key === "borrowcapacity" || key === "borrowcap") return "borrow"
  return null
}

/**
 * Governance Activity at the Protocol Parameters' capacities: each capacity's history is scaled by one factor so its
 * latest change ends on the figure Key Statistics shows. GHO read "$22.70M → $25.00M" under a $95.0M Deposit capacity
 * and "$8.80M → $10.00M" of Borrow capacity against $61.46M borrowed (23 Dec QA).
 */
function capacityChangelog(content: any, params: any): any {
  if (!content || !Array.isArray(content.changelog) || !Array.isArray(params?.parameters)) return content
  const now = new Map<string, number>()
  for (const row of params.parameters) {
    const kind = capacityKind(row?.id)
    const usd = parseUsdLabel(row?.value)
    if (kind && usd != null && usd > 0) now.set(kind, usd)
  }
  const factor = new Map<string, number>()
  for (const [kind, usd] of now) {
    const latest = content.changelog
      .filter((entry: any) => capacityKind(entry?.parameter) === kind)
      .sort((a: any, b: any) => (a.date < b.date ? 1 : -1))[0]
    const was = parseUsdLabel(latest?.current)
    if (was != null && was > 0 && Math.abs(usd / was - 1) > 1e-9) factor.set(kind, usd / was)
  }
  if (factor.size === 0) return content
  const scaled = (label: unknown, by: number) => {
    const usd = parseUsdLabel(label)
    return usd != null ? capacityUsdLabel(usd * by) : label
  }
  return {
    ...content,
    changelog: content.changelog.map((entry: any) => {
      const by = factor.get(capacityKind(entry?.parameter) ?? "")
      return by ? { ...entry, previous: scaled(entry.previous, by), current: scaled(entry.current, by) } : entry
    }),
  }
}

/** Every 0x hex string and Convex-style id of a template, turned so a derived market never shares its template's. */
function turnIds(text: string, salt: string): string {
  const shift = 1 + Math.floor(unit(salt, "ids") * 14)
  const hex = "0123456789abcdef"
  const turnHex = (body: string) =>
    body.replace(/[0-9a-fA-F]/g, (ch) => {
      const lower = ch.toLowerCase()
      const next = hex[(hex.indexOf(lower) + shift) % 16]!
      return ch === lower ? next : next.toUpperCase()
    })
  return text
    .replace(/0x([0-9a-fA-F]{4,})/g, (_, body: string) => `0x${turnHex(body)}`)
    // A short address label's tail ("0x730D...F60E").
    .replace(/(\.\.\.|…)([0-9a-fA-F]{4})\b/g, (_, dots: string, body: string) => `${dots}${turnHex(body)}`)
    .replace(/\bk1([0-9a-z]{28,})/g, (_, body: string) => `k1${body.split("").reverse().join("")}`)
}

/** A derived Earn market's per-market file: its template's, renamed, at its own ledger figures (`hub`). */
export function derivedLendFile(template: Row, slug: string, hub: HubFigures | undefined): Row {
  const spec = DERIVED_LEND_MARKETS[slug]
  if (!spec || !template) return template
  const fromSlug = spec.from
  const renamed = JSON.parse(
    turnIds(
      JSON.stringify(template)
        .replaceAll(spec.fromName, spec.name)
        .replaceAll(spec.fromSymbol, spec.symbol)
        .replace(new RegExp(`\\b${fromSlug}\\b`, "g"), slug)
        .replaceAll(`/asset-icons/${slug}.svg`, spec.icon),
      slug,
    ),
  )
  return ledgerLendFile(renamed, hub)
}
