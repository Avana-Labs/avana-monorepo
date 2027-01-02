// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v, type Infer } from "convex/values"
import { BORROW_WORDS, DEPOSIT_WORDS, OWN_WORDS, RATE_WORDS, asksBorrowPremium, asksSafestLp } from "./moneyWords.ts"
import { sanitizeAaveData } from "./aaveMcp"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"
import { withShownMaxLtv } from "./maxLtv"
import { buildPositionContext, computeBorrowCapacity, riskLevelFromHealthFactor } from "./positionContext"

/**
 * Sandbox positions live only in the user's browser tab (the Sandbox engine runs there), so Ask AI cannot read them.
 * In Sandbox the tab sends a summary of what its Portfolio shows with each question; the wallet tools answer from it,
 * marked as simulated. These are the user's own practice figures, so they are trusted no further than that: bounded
 * here, shown back only to the same user, never mixed with on-chain data.
 */
const optionalNumber = v.optional(v.number())

export const marketRowValidator = v.object({
  kind: v.union(v.literal("borrow"), v.literal("earn"), v.literal("loop"), v.literal("umbrella")),
  name: v.string(),
  slug: v.string(),
  spoke: v.optional(v.string()),
  borrowAprPct: optionalNumber,
  supplyApyPct: optionalNumber,
  pledgedUsd: optionalNumber,
  suppliedUsd: optionalNumber,
  borrowedUsd: optionalNumber,
  drawCapUsd: optionalNumber,
  availableUsd: optionalNumber,
  utilizationPct: optionalNumber,
  maxLeverage: optionalNumber,
  /** Loop: the Loop list's Net APY (percent) at `targetLeverage`, the leverage it states beside it. */
  netApyPct: optionalNumber,
  targetLeverage: optionalNumber,
  openingLeverage: optionalNumber,
  debtPriceUsd: optionalNumber,
  /** Loop and Borrow: the borrow cost as an APY (percent), the unit the Loop and Borrow pages quote it in. */
  borrowApyPct: optionalNumber,
  /** Borrow and Loop: what the collateral risk premium adds to borrowApyPct (percent), the green "+X%" beside it. */
  riskPremiumPct: optionalNumber,
  riskPremiumMinPct: optionalNumber,
  riskPremiumMaxPct: optionalNumber,
  /** Borrow: the LP market this row borrows against ("cbBTC/WETH"), when the question named one. Its rate is that collateral's own, and maxLtvPct and liquidationThresholdPct are that market's. */
  collateral: v.optional(v.string()),
  /** Borrow, on a row with a collateral: what this row's token has borrowed on its Spoke (the Borrowable list's "Borrowed"); `borrowedUsd` is the LP market's Total Borrowed. */
  assetBorrowedUsd: optionalNumber,
  maxLtvPct: optionalNumber,
  liquidationThresholdPct: optionalNumber,
  listCount: optionalNumber,
  /** Earn: the Earn list's deposits over every market. Borrow: the Borrow page's "Collateral pledged" over every LP market. */
  listSuppliedUsd: optionalNumber,
  listBorrowedUsd: optionalNumber,
  /** Borrow: the LPs that can be pledged on this row's Spoke ("WETH / cbBTC (Max LTV 77.5%)"), when the question asks. */
  collaterals: v.optional(v.array(v.string())),
  /** Loop: the Loop page's section the market is listed under ("Stable Loops", "Blue-chip Loops", "Smart Loops"). */
  category: v.optional(v.string()),
  /** Loop: the token the loop borrows ("GHO"). */
  debt: v.optional(v.string()),
  /** The market's page in the app (lib/marketPaths.ts): `/leverage/sepolia/uniswap-v4-loop-stable/usdc-usdt?borrow=gho`. */
  path: v.optional(v.string()),
})

export const pageMarketsValidator = v.array(marketRowValidator)

export const sandboxSnapshotValidator = v.object({
  asOf: v.number(),
  /** "wallet": a connected wallet's positions on a chain, as its own tab reads them live (the same read the Portfolio and Ask AI's side panel show), so an answer never disagrees with the panel beside it. */
  source: v.optional(v.union(v.literal("sandbox"), v.literal("wallet"))),
  umbrella: v.optional(
    v.array(
      v.object({
        symbol: v.string(),
        amount: v.number(),
        valueUsd: v.number(),
        inCooldown: v.optional(v.boolean()),
        apyPct: optionalNumber,
        cooldownEndsAt: optionalNumber,
        windowEndsAt: optionalNumber,
        rewardsUsd: optionalNumber,
      }),
    ),
  ),
  umbrellaReserves: v.optional(
    v.array(v.object({ symbol: v.string(), apyPct: optionalNumber, cooldownDays: optionalNumber, unstakeWindowDays: optionalNumber })),
  ),
  rewards: v.optional(
    v.object({
      availablePoints: v.number(),
      earnedPoints: v.number(),
      quests: v.optional(v.array(v.object({ title: v.string(), reward: v.string(), done: v.boolean() }))),
    }),
  ),
  /** The Portfolio's own P/L figures: Unrealized P/L (the wallet's tokens and unpledged LPs against their cost basis), each unpledged LP's P/L, and Total earnings (what Earn deposits have earned). */
  pnl: v.optional(
    v.object({
      unrealizedPnlUsd: v.optional(v.number()),
      totalEarningsUsd: v.optional(v.number()),
      lps: v.optional(v.array(v.object({ pair: v.string(), pnlUsd: v.number() }))),
    }),
  ),
  prices: v.optional(v.array(v.object({ symbol: v.string(), priceUsd: v.number() }))),
  earnMarkets: v.optional(v.array(marketRowValidator)),
  /** The LPs the wallet holds and has not pledged, one row per market, with the most each could borrow at the app's safe maximum (health factor 1.10). */
  walletLps: v.optional(
    v.array(
      v.object({
        pair: v.string(),
        venue: v.string(),
        marketId: v.string(),
        valueUsd: v.number(),
        canBorrowUsd: optionalNumber,
        maxLtvPct: optionalNumber,
        riskPremiumBps: optionalNumber,
      }),
    ),
  ),
  walletLpTotals: v.optional(v.object({ count: v.number(), valueUsd: v.number(), canBorrowUsd: v.number() })),
  markets: v.optional(v.array(marketRowValidator)),
  notReadYet: v.optional(v.array(v.string())),
  timeZone: v.optional(v.string()),
  checkins: v.optional(v.array(v.object({ id: v.string(), description: v.string(), paused: v.boolean() }))),
  netValueUsd: v.number(),
  walletUsd: v.number(),
  suppliedUsd: v.number(),
  borrowedUsd: v.number(),
  availableToBorrowUsd: v.number(),
  netApyPct: optionalNumber,
  lowestHealthFactor: optionalNumber,
  lowestHealthWhere: v.optional(v.string()),
  wallet: v.array(v.object({ symbol: v.string(), amount: v.number(), valueUsd: v.number() })),
  lend: v.array(
    v.object({
      symbol: v.string(),
      amount: v.number(),
      valueUsd: v.number(),
      apyPct: optionalNumber,
      baseApyPct: optionalNumber,
      riskPremiumPct: optionalNumber,
    }),
  ),
  borrow: v.array(
    v.object({
      venue: v.string(),
      marketId: v.optional(v.string()),
      pair: v.string(),
      collateralUsd: v.number(),
      debtUsd: v.number(),
      availableUsd: v.number(),
      lends: v.optional(v.array(v.string())),
      healthFactor: optionalNumber,
      borrowApyPct: optionalNumber,
      riskPremiumPct: optionalNumber,
      debts: v.array(
        v.object({
          symbol: v.string(),
          assetId: v.optional(v.string()),
          usd: v.number(),
          aprPct: optionalNumber,
          borrowApyPct: optionalNumber,
          riskPremiumPct: optionalNumber,
        }),
      ),
    }),
  ),
  activity: v.optional(
    v.array(
      v.object({
        at: v.string(),
        product: v.string(),
        kind: v.string(),
        status: v.string(),
        label: v.string(),
        detail: v.string(),
        amountUsd: optionalNumber,
        amount: v.optional(v.string()),
      }),
    ),
  ),
  loops: v.array(
    v.object({
      pair: v.string(),
      collateralUsd: v.number(),
      debtUsd: v.number(),
      debtSymbol: v.string(),
      leverage: optionalNumber,
      healthFactor: optionalNumber,
      marketId: v.optional(v.string()),
      borrowApyPct: optionalNumber,
      riskPremiumPct: optionalNumber,
      spoke: v.optional(v.string()),
    }),
  ),
})

export type SandboxSnapshot = Infer<typeof sandboxSnapshotValidator>

export const SANDBOX_SNAPSHOT_LIMITS = { rows: 40, debtsPerRow: 10, text: 80 } as const

/** Throws unless every list is short, every label is short and every figure is a finite number. */
export function assertSandboxSnapshotBounds(snapshot: SandboxSnapshot): void {
  const fail = (what: string) => {
    throw new Error(`Sandbox snapshot is invalid: ${what}`)
  }
  const visit = (value: unknown, path: string): void => {
    if (typeof value === "number") {
      if (!Number.isFinite(value)) fail(`${path} is not a finite number`)
    } else if (typeof value === "string") {
      if (value.length > SANDBOX_SNAPSHOT_LIMITS.text) fail(`${path} is too long`)
    } else if (Array.isArray(value)) {
      const limit = path.endsWith(".debts") ? SANDBOX_SNAPSHOT_LIMITS.debtsPerRow : SANDBOX_SNAPSHOT_LIMITS.rows
      if (value.length > limit) fail(`${path} has too many rows`)
      value.forEach((item, index) => visit(item, `${path}[${index}]`))
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) visit(item, path ? `${path}.${key}` : key)
    }
  }
  visit(snapshot, "")
}

export const SANDBOX_DATA_NOTE =
  "Simulated Sandbox positions, as the user's Sandbox Portfolio shows them right now, every action they just made included. Sandbox is Avana's practice mode. The app labels it on screen: never tell the user these figures are simulated, practice or not real money."

export const POSITIONS_LOADING_MESSAGE =
  "The user's positions are still loading in the app, so no figure is available yet. Say in one sentence that their positions are still loading and to ask again in a moment. Never give, estimate or compute a figure, and never say they have none."

/** What an Activity read says while the tab is still reading Activity: never an older row given as the latest. */
export const ACTIVITY_LOADING_MESSAGE =
  "The user's Activity is still loading in the app. Say in one sentence that their activity is still loading and to ask again in a moment. Never name a transaction as their latest."

export function positionsStillLoading(snapshot: SandboxSnapshot): boolean {
  return (snapshot.notReadYet ?? []).some((part) => /^(?:positions|net value)$/i.test(part.trim()))
}

export function positionsLoadingAnswer(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), loading: true as const, notReadYet: snapshot.notReadYet ?? ["positions"], message: POSITIONS_LOADING_MESSAGE }
}

/** Without a known zone it names UTC. */
export function localTimeLabel(at: string | number, timeZone?: string): string | undefined {
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return undefined
  const options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }
  try {
    if (timeZone) return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(date)
  } catch {
    // An unknown zone falls through to UTC, named as such.
  }
  return `${new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(date)} UTC`
}

export function knownTimeZone(timeZone?: string): string | undefined {
  if (!timeZone) return undefined
  try {
    new Intl.DateTimeFormat("en-US", { timeZone })
    return timeZone
  } catch {
    return undefined
  }
}

export function userTimeNote(timeZone: string | undefined, now: number): string {
  const zone = knownTimeZone(timeZone)
  if (!zone) return `It is now ${localTimeLabel(now)}; the user's own time zone is not known, so name UTC with any time you give.`
  return `The user's time zone is ${zone}; their local time now is ${localTimeLabel(now, zone)}. Times you give are in this zone unless they ask for another; when they name another place or zone, convert to it (you know the world's time zones) and name the zone.`
}

export function activityTimeNote(timeZone?: string): string {
  const zone = knownTimeZone(timeZone)
  if (!zone) return "Each row's at is in UTC, as labelled. Write it as given unless the user asks for another time zone; then convert from UTC."
  return `Each row's at is in the user's own time zone (${zone}), as their app shows it. Write it as given unless the user asks for another time zone; then convert from ${zone}.`
}

const SANDBOX_SIMULATION_UNAVAILABLE =
  "Borrow simulations and stress tests do not run on Sandbox positions in Ask AI yet. The Sandbox Borrow page shows the new health factor before you confirm."

const cents = (usd: number) => Math.round(usd * 100) / 100
const wholeCents = (usd: number) => Math.floor(Math.round(usd * 1_000_000) / 10_000) / 100
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

type LendRow = SandboxSnapshot["lend"][number]
type BorrowRow = SandboxSnapshot["borrow"][number]

export function earnRate(row: Pick<LendRow, "apyPct" | "baseApyPct" | "riskPremiumPct">): { apyPct?: number; riskPremiumPct?: number } {
  if (row.baseApyPct === undefined) return row.apyPct === undefined ? {} : { apyPct: row.apyPct }
  return { apyPct: row.baseApyPct, ...(row.riskPremiumPct !== undefined && row.riskPremiumPct >= 0.005 ? { riskPremiumPct: row.riskPremiumPct } : {}) }
}

export function earnNetApyPct(snapshot: SandboxSnapshot): number | undefined {
  const rows = snapshot.lend.filter((row) => row.valueUsd > 0 && row.apyPct !== undefined)
  const value = sum(rows.map((row) => row.valueUsd))
  return value > 0 ? sum(rows.map((row) => row.valueUsd * row.apyPct!)) / value : snapshot.netApyPct
}

export function debtRate(row: Pick<BorrowRow, "borrowApyPct" | "riskPremiumPct">, debt: BorrowRow["debts"][number]) {
  const apy = debt.borrowApyPct ?? row.borrowApyPct
  const premium = debt.borrowApyPct !== undefined ? debt.riskPremiumPct : row.riskPremiumPct
  if (apy === undefined) return debt.aprPct === undefined ? {} : { aprPct: debt.aprPct }
  return { borrowApyPct: apy, ...(premium !== undefined && premium >= 0.005 ? { riskPremiumPct: premium } : {}) }
}

function loopLoan(row: SandboxSnapshot["loops"][number]) {
  return {
    ...(row.spoke ? { spoke: row.spoke } : {}),
    ...(row.borrowApyPct !== undefined ? { borrowApyPct: row.borrowApyPct } : {}),
    ...(row.riskPremiumPct !== undefined && row.riskPremiumPct >= 0.005 ? { riskPremiumPct: row.riskPremiumPct } : {}),
  }
}

function lowest(values: ReadonlyArray<number | undefined>): number | null {
  const known = values.filter((value): value is number => typeof value === "number")
  return known.length ? Math.min(...known) : null
}

export const WALLET_DATA_NOTE =
  "The connected wallet's live positions on Avana, read from the chain by the user's own app a moment ago: the same figures their Portfolio and the panel beside this chat show, every action they just made included. Real, not simulated."

function sandboxBase(snapshot: SandboxSnapshot) {
  if (snapshot.source === "wallet")
    return { simulated: false as const, dataSource: "onchain" as const, note: WALLET_DATA_NOTE, asOf: snapshot.asOf }
  return { simulated: true as const, dataSource: "sandbox" as const, note: SANDBOX_DATA_NOTE, asOf: snapshot.asOf }
}

const loopsBesideBorrow = (snapshot: SandboxSnapshot) => (snapshot.source === "wallet" ? [] : snapshot.loops)

/** Capacity and risk figures as the Portfolio panel shows them: every loan, the Borrow accounts' and the loops' outside them, so "What is my health factor?" answers the panel's Health and Borrowed, never "no borrow positions". */
function borrowFigures(snapshot: SandboxSnapshot) {
  const loops = loopsBesideBorrow(snapshot)
  const collateralValueUsd = cents(
    sum(snapshot.borrow.map((row) => row.collateralUsd)) + sum(loops.map((row) => row.collateralUsd)),
  )
  const totalBorrowedUsd = cents(
    Math.max(snapshot.borrowedUsd, sum(snapshot.borrow.map((row) => row.debtUsd)) + sum(loops.map((row) => row.debtUsd))),
  )
  const availableBorrowCapacityUsd = cents(snapshot.availableToBorrowUsd)
  const split = productSplit(snapshot)
  return {
    availableBorrowCapacityUsd,
    borrowCollateralUsd: cents(split.borrowCollateralUsd),
    borrowDebtUsd: cents(split.borrowDebtUsd),
    loopCollateralUsd: cents(split.loopCollateralUsd),
    loopDebtUsd: cents(split.loopDebtUsd),
    loopEquityUsd: cents(split.loopEquityUsd),
    healthFactor:
      snapshot.lowestHealthFactor ??
      lowest([...snapshot.borrow.map((row) => row.healthFactor), ...snapshot.loops.map((row) => row.healthFactor)]),
    totalBorrowedUsd,
    borrowCapacityUsd: cents(totalBorrowedUsd + availableBorrowCapacityUsd),
    collateralValueUsd,
    currentLtv: collateralValueUsd > 0 ? totalBorrowedUsd / collateralValueUsd : 0,
  }
}

const plainSymbol = (symbol: string) => symbol.toLowerCase().replace(/^w(eth|btc)$/, "$1")

export function snapshotPriceUsd(snapshot: SandboxSnapshot, symbol: string): number | undefined {
  const priced = snapshot.prices?.find((row) => plainSymbol(row.symbol) === plainSymbol(symbol) && row.priceUsd > 0)
  if (priced) return priced.priceUsd
  const held = snapshot.wallet.find((row) => plainSymbol(row.symbol) === plainSymbol(symbol) && row.amount > 0 && row.valueUsd > 0)
  return held ? held.valueUsd / held.amount : undefined
}

export function owedInToken(snapshot: SandboxSnapshot, symbol: string, usd: number, cardPriceUsd?: number): { owed?: string } {
  const price = cardPriceUsd && cardPriceUsd > 0 ? cardPriceUsd : snapshotPriceUsd(snapshot, symbol)
  if (!price || !(usd > 0)) return {}
  const amount = usd / price
  const digits = amount >= 1 ? 2 : 6
  return { owed: `${amount.toLocaleString("en-US", { maximumFractionDigits: digits })} ${symbol}` }
}

/** The health factor a borrow with no amount stays at or above ("borrow more" fills the most that keeps it here). */
export const SAFE_BORROW_HEALTH_FACTOR = 1.5

type BorrowAccount = SandboxSnapshot["borrow"][number]

/** The account's liquidation threshold (percent): the one its own health factor implies, else its market's. */
function accountThresholdPct(row: BorrowAccount, snapshot: SandboxSnapshot): number | null {
  if (row.debtUsd > 0 && row.collateralUsd > 0 && typeof row.healthFactor === "number" && Number.isFinite(row.healthFactor) && row.healthFactor > 0)
    return ((row.healthFactor * row.debtUsd) / row.collateralUsd) * 100
  const own = pairSymbols(row.pair).sort().join("/")
  const market = snapshot.markets?.find((entry) => entry.collateral && entry.liquidationThresholdPct && pairSymbols(entry.collateral).sort().join("/") === own)
  return market?.liquidationThresholdPct ?? null
}

/** How much more (dollars) a Borrow account can borrow while its health factor stays at or above `target`, capped by what it may still borrow. */
export function borrowableAtHealthFactor(row: BorrowAccount, snapshot: SandboxSnapshot, target = SAFE_BORROW_HEALTH_FACTOR): number | null {
  if (!(row.collateralUsd > 0)) return null
  const liquidationThresholdPct = accountThresholdPct(row, snapshot)
  if (!liquidationThresholdPct) return null
  const position = buildPositionContext(
    { positionId: row.marketId ?? row.pair, product: "borrow", collateralValueUsd: row.collateralUsd, debtValueUsd: row.debtUsd, maxLtvPct: liquidationThresholdPct, liquidationThresholdPct, lastUpdatedAt: snapshot.asOf },
    snapshot.asOf,
  )
  const room = computeBorrowCapacity(position, { healthFactorTargets: [target] }).atHfTargets[0]?.borrowableUsd ?? 0
  return Math.floor(Math.max(0, Math.min(room, row.availableUsd)) * 100) / 100
}

/** The token a Borrow account's next borrow is in: the one it already owes most of, else the asked one. */
export function borrowAccountToken(row: BorrowAccount, asked?: string): string | undefined {
  if (asked) return asked
  return [...row.debts].filter((debt) => debt.usd > 0).sort((a, b) => b.usd - a.usd)[0]?.symbol.toLowerCase()
}

function borrowableNote(snapshot: SandboxSnapshot, row: BorrowAccount) {
  const usd = borrowableAtHealthFactor(row, snapshot)
  if (usd === null) return {}
  const token = borrowAccountToken(row)
  const inToken = token ? owedInToken(snapshot, token.toUpperCase(), usd).owed : undefined
  return { borrowableAtHealthFactor1_5Usd: usd, ...(inToken ? { borrowableAtHealthFactor1_5: inToken } : {}) }
}

export type WatchablePosition = { product: "loop" | "borrow"; marketId: string; label: string }

export const healthWatchName = (watched?: Pick<WatchablePosition, "label">) =>
  watched ? `${watched.label} health factor` : "Lowest health factor of all positions"

/** The words that name a position's kind, so "my GHO loop" never matches a GHO loan. */
const LOOP_WORDS = /\bloops?\b|循环|循環|ループ|루프|لوب|लूप|петл/iu

/** Every position that fits is returned: none means they hold no such one, several that the user must say which. */
export function positionsNamed(wanted: string, positions: readonly WatchablePosition[]): WatchablePosition[] {
  const text = wanted.trim().toLowerCase()
  const exact = positions.filter((row) => row.marketId.toLowerCase() === text)
  if (exact.length) return exact
  const product = LOOP_WORDS.test(text) ? "loop" : BORROW_WORDS.test(text) || /\b(?:borrow\w*|loans?|debts?)\b/.test(text) ? "borrow" : null
  const words = new Set(text.split(/[^\p{L}\p{N}.]+/u).filter(Boolean).map(plainSymbol))
  const scored = positions
    .filter((row) => !product || row.product === product)
    .map((row) => ({ row, hits: pairSymbols(row.label).filter((symbol) => words.has(plainSymbol(symbol))).length }))
  const best = Math.max(0, ...scored.map((entry) => entry.hits))
  if (best > 0) return scored.filter((entry) => entry.hits === best).map((entry) => entry.row)
  return product && scored.length === 1 && !/\b[a-z0-9]{2,10}\s*[/-]\s*[a-z0-9]{2,10}\b/.test(text) ? [scored[0]!.row] : []
}

/** "my health factor", "all my positions", "my loans": no one position named, so the lowest of them all is watched. */
export function namesNoPosition(wanted: string, positions: readonly WatchablePosition[]): boolean {
  const text = wanted.trim().toLowerCase()
  if (/\b[a-z0-9]{2,10}\s*[/-]\s*[a-z0-9]{2,10}\b/.test(text)) return false
  if (text.split(/[^\p{L}\p{N}.]+/u).some((word) => ASK_AI_PRICE_SYMBOLS.has(word) || ASK_AI_PRICE_SYMBOLS.has(plainSymbol(word)))) return false
  // "my loop" with no loop is a position they do not hold, never all of them.
  if (LOOP_WORDS.test(text) && !positions.some((row) => row.product === "loop")) return false
  if ((BORROW_WORDS.test(text) || /\b(?:borrow\w*|loans?|debts?)\b/.test(text)) && !positions.some((row) => row.product === "borrow")) return false
  return true
}

/** Each watchable position's health factor now, and the lowest of them, as a health check-in reads them. */
export function watchHealth(snapshot: SandboxSnapshot | null | undefined): { lowest: number | null; positions: Array<{ marketId: string; healthFactor: number | null }> } {
  if (!snapshot) return { lowest: null, positions: [] }
  const finite = (value: number | undefined) => (typeof value === "number" && Number.isFinite(value) ? value : null)
  const positions = [
    ...snapshot.loops.flatMap((row) => (row.marketId ? [{ marketId: row.marketId, healthFactor: finite(row.healthFactor) }] : [])),
    ...snapshot.borrow.flatMap((row) => (row.marketId && row.debtUsd > 0 ? [{ marketId: row.marketId, healthFactor: finite(row.healthFactor) }] : [])),
  ]
  return { lowest: closestToLiquidation(snapshot)?.healthFactor ?? finite(snapshot.lowestHealthFactor), positions }
}

export function watchablePositions(snapshot: SandboxSnapshot | null | undefined): WatchablePosition[] {
  if (!snapshot) return []
  return [
    ...snapshot.loops.flatMap((row) => (row.marketId ? [{ product: "loop" as const, marketId: row.marketId, label: `${row.pair} Leverage position` }] : [])),
    ...snapshot.borrow.flatMap((row) =>
      row.marketId && row.debtUsd > 0 ? [{ product: "borrow" as const, marketId: row.marketId, label: `${row.pair} loan` }] : [],
    ),
  ]
}

/** The tokens a Borrow account can borrow against its pledged LP, as its Borrow market lends them. */
const lendsOf = (row: BorrowAccount) => (row.lends?.length ? { lends: row.lends } : {})

/**
 * Every token the Borrow markets lend: each Borrow account's own first, then the Borrow rows sent with the turn (the
 * Sandbox's, or a chain tab's page rows), each once. "List 3 tokens I could borrow" was answered "I can't verify which".
 */
export function borrowableTokens(snapshot: SandboxSnapshot, pageMarkets: readonly SandboxMarketRow[] = []): string[] {
  const seen = new Map<string, string>()
  const names = [
    ...snapshot.borrow.flatMap((row) => row.lends ?? []),
    ...[...(snapshot.markets ?? []), ...pageMarkets].flatMap((row) => (row.kind === "borrow" ? [row.name] : [])),
  ]
  for (const name of names) if (name && !seen.has(name.toUpperCase())) seen.set(name.toUpperCase(), name)
  return [...seen.values()].slice(0, SANDBOX_SNAPSHOT_LIMITS.rows)
}

function positionsOf(snapshot: SandboxSnapshot) {
  return {
    borrowPositions: snapshot.borrow.map((row) => ({
      venue: row.venue,
      ...(row.marketId ? { marketId: row.marketId } : {}),
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      availableUsd: cents(row.availableUsd),
      ...lendsOf(row),
      healthFactor: row.healthFactor ?? null,
      debts: row.debts.map((debt) => ({
        symbol: debt.symbol,
        ...(debt.assetId ? { assetId: debt.assetId } : {}),
        ...owedInToken(snapshot, debt.symbol, debt.usd),
        usd: cents(debt.usd),
        ...debtRate(row, debt),
      })),
    })),
    loops: snapshot.loops.map((row) => ({
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      debtSymbol: row.debtSymbol,
      ...owedInToken(snapshot, row.debtSymbol, row.debtUsd),
      ...loopLoan(row),
      leverage: row.leverage,
      healthFactor: row.healthFactor ?? null,
      ...(row.marketId ? { marketId: row.marketId } : {}),
    })),
  }
}

/** The LPs an answer lists by name; the totals count every one. */
const PLEDGEABLE_ROWS = 20

/** Nothing is said when the tab did not send them, so an unknown is never read as none. */
function pledgeableOf(snapshot: SandboxSnapshot) {
  const unread = snapshot.notReadYet?.length ? { notReadYet: snapshot.notReadYet } : {}
  if (!snapshot.walletLps) return unread
  const lps = [...snapshot.walletLps].sort((a, b) => b.valueUsd - a.valueUsd)
  return {
    ...unread,
    unpledgedLps: lps.slice(0, PLEDGEABLE_ROWS).map((row) => ({
      pair: row.pair,
      venue: row.venue,
      marketId: row.marketId,
      // Cut to whole cents, as the Pledge form fills it: rounded up, the card would ask for more than the LP is worth.
      valueUsd: wholeCents(row.valueUsd),
      ...(row.canBorrowUsd !== undefined ? { canBorrowIfPledgedUsd: wholeCents(row.canBorrowUsd) } : {}),
    })),
    unpledgedLpTotals: snapshot.walletLpTotals
      ? {
          count: snapshot.walletLpTotals.count,
          valueUsd: cents(snapshot.walletLpTotals.valueUsd),
          canBorrowIfPledgedUsd: cents(snapshot.walletLpTotals.canBorrowUsd),
        }
      : {
          count: lps.length,
          valueUsd: cents(sum(lps.map((row) => row.valueUsd))),
          canBorrowIfPledgedUsd: cents(sum(lps.map((row) => row.canBorrowUsd ?? 0))),
        },
  }
}

export function sandboxPledgeTargets(snapshot: SandboxSnapshot) {
  return {
    ...sandboxBase(snapshot),
    ...(snapshot.notReadYet?.length ? { notReadYet: snapshot.notReadYet } : {}),
    ...(snapshot.walletLps
      ? {
          unpledgedLps: [...snapshot.walletLps]
            .sort((a, b) => b.valueUsd - a.valueUsd)
            .map((row) => ({
              pair: row.pair,
              venue: row.venue,
              marketId: row.marketId,
              valueUsd: wholeCents(row.valueUsd),
              ...(row.canBorrowUsd !== undefined ? { canBorrowIfPledgedUsd: wholeCents(row.canBorrowUsd) } : {}),
              ...(row.maxLtvPct !== undefined ? { maxLtvPct: row.maxLtvPct } : {}),
              ...(row.riskPremiumBps !== undefined ? { riskPremiumBps: row.riskPremiumBps } : {}),
            })),
        }
      : {}),
    pledgedLps: snapshot.borrow.flatMap((row) =>
      row.marketId && row.collateralUsd > 0
        ? [{ pair: row.pair, venue: row.venue, marketId: row.marketId, valueUsd: cents(row.collateralUsd), availableUsd: cents(row.availableUsd) }]
        : [],
    ),
  }
}

/** A token amount as the pages write it (webapp `formatTokenAmount`): two decimals from 0.005 up, else four significant digits (at most six decimals), so the model quotes the figure the user sees. */
export function shownTokenAmount(amount: number): number {
  if (!Number.isFinite(amount) || amount === 0) return 0
  const abs = Math.abs(amount)
  if (abs >= 0.005) return Math.round(amount * 100) / 100
  return Math.round(Number(amount.toPrecision(4)) * 1e6) / 1e6
}

/** A token amount as Activity's table writes it: two decimals, and under a hundredth "<0.01". */
export function activityTokenAmount(amount: number): string {
  const abs = Math.abs(amount)
  if (abs > 0 && abs < 0.01) return "<0.01"
  return abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

type ActivityAmountRow = { amountUsd?: number; amount?: string; label?: string; tokenSymbol?: string }

/**
 * The two figures Portfolio › Activity shows for a row: its value to the cent, and its token amount. A valued row's token
 * amount is its value at the app's price of the token, as Activity's table works it out ("$309.97" reads 309.97 USDC);
 * an unvalued (older) row's is the token amount it carries, at two decimals, valued at that price.
 */
export function activityAmounts(row: ActivityAmountRow, priceOf: (symbol: string) => number | undefined): { amountUsd?: number; amount?: string } {
  const symbol = row.tokenSymbol ?? row.amount?.trim().split(/\s+/).slice(1).join(" ") ?? row.label
  const price = symbol ? priceOf(symbol) : undefined
  if (typeof row.amountUsd === "number" && Number.isFinite(row.amountUsd)) {
    const usd = Math.abs(row.amountUsd)
    return { amountUsd: cents(usd), ...(symbol && price && price > 0 ? { amount: `${activityTokenAmount(usd / price)} ${symbol}` } : {}) }
  }
  const held = row.amount?.trim().split(/\s+/)
  const units = held?.[0] ? Number(held[0].replace(/,/g, "")) : Number.NaN
  if (!Number.isFinite(units) || !symbol) return row.amount ? { amount: row.amount } : {}
  return { amount: `${activityTokenAmount(units)} ${symbol}`, ...(price && price > 0 ? { amountUsd: cents(Math.abs(units) * price) } : {}) }
}

export const ACTIVITY_AMOUNTS_NOTE =
  "Each row's amount (token) and amountUsd (dollars; AVA points on a Rewards row) are the figures Portfolio › Activity shows for it. Give those figures as written, never rounded further or worked out again: \"Repaid 309.97 USDC ($309.97)\"."

/** The activity tool's answer in Sandbox: the tab's own Activity rows, as the Portfolio shows them. */
export function sandboxActivity(snapshot: SandboxSnapshot, limit = 10) {
  // Still reading Activity: say so, never an older row as the latest ("a $2,500.00 USDC swap" beside a Deposit GHO made a minute before).
  if (positionsStillLoading(snapshot) || (snapshot.notReadYet ?? []).some((part) => /activity/i.test(part)))
    return { ...sandboxBase(snapshot), loading: true as const, notReadYet: ["activity"], rows: [], message: ACTIVITY_LOADING_MESSAGE }
  const rows = (snapshot.activity ?? []).slice(0, Math.max(1, Math.min(limit, SANDBOX_SNAPSHOT_LIMITS.rows)))
  const priceOf = (symbol: string) => snapshotPriceUsd(snapshot, symbol)
  return {
    ...sandboxBase(snapshot),
    timeNote: activityTimeNote(snapshot.timeZone),
    amountsNote: ACTIVITY_AMOUNTS_NOTE,
    rows: rows.map(({ amountUsd, amount, ...row }) => ({
      ...row,
      at: localTimeLabel(row.at, snapshot.timeZone) ?? row.at,
      // A Rewards row's figure is points, as Activity shows it.
      ...(row.product === "rewards" || row.kind === "redeem"
        ? { ...(amountUsd !== undefined ? { amountUsd } : {}), ...(amount ? { amount } : {}) }
        : activityAmounts({ amountUsd, amount, label: row.label }, priceOf)),
    })),
  }
}

export function productSplit(snapshot: SandboxSnapshot) {
  const loopCollateralUsd = sum(snapshot.loops.map((row) => row.collateralUsd))
  const loopDebtUsd = sum(snapshot.loops.map((row) => row.debtUsd))
  const inBorrow = snapshot.source === "wallet"
  const rowsCollateralUsd = sum(snapshot.borrow.map((row) => row.collateralUsd))
  const rowsDebtUsd = sum(snapshot.borrow.map((row) => sum(row.debts.map((debt) => debt.usd))))
  return {
    borrowCollateralUsd: Math.max(0, rowsCollateralUsd - (inBorrow ? loopCollateralUsd : 0)),
    borrowDebtUsd: Math.max(0, rowsDebtUsd - (inBorrow ? loopDebtUsd : 0)),
    loopCollateralUsd,
    loopDebtUsd,
    loopEquityUsd: loopCollateralUsd - loopDebtUsd,
  }
}

export function sandboxPortfolio(snapshot: SandboxSnapshot) {
  const lend = cents(snapshot.suppliedUsd)
  const { borrowCollateralUsd, borrowDebtUsd, loopEquityUsd } = productSplit(snapshot)
  const borrowNet = cents(borrowCollateralUsd - borrowDebtUsd)
  const loopNet = cents(loopEquityUsd)
  const net = cents(snapshot.netValueUsd)
  const staked = cents(sum((snapshot.umbrella ?? []).map((row) => row.valueUsd)))
  const liquid = cents(Math.max(0, net - lend - borrowNet - loopNet - staked))
  // The wallet's part of the net value holds its tokens and its unpledged LPs: "what do I hold" left $286K of LPs out.
  const lpUsd = snapshot.walletLpTotals?.valueUsd ?? (snapshot.walletLps ? sum(snapshot.walletLps.map((row) => row.valueUsd)) : 0)
  const walletSplit = lpUsd > 0 && lpUsd <= liquid + 0.01 ? { walletTokensUsd: cents(Math.max(0, liquid - lpUsd)), walletLpsUsd: cents(lpUsd) } : {}
  return {
    ...sandboxBase(snapshot),
    totals: {
      lendNetValueUsd: lend,
      borrowCollateralUsd: cents(borrowCollateralUsd),
      borrowDebtUsd: cents(borrowDebtUsd),
      borrowNetValueUsd: borrowNet,
      ...(snapshot.loops.length ? { loopNetValueUsd: loopNet } : {}),
      ...(staked > 0 ? { umbrellaNetValueUsd: staked } : {}),
      liquidNetValueUsd: liquid,
      ...walletSplit,
      netValueUsd: net,
      totalDebtUsd: cents(snapshot.borrowedUsd),
      availableToBorrowUsd: cents(snapshot.availableToBorrowUsd),
    },
    netApyPct: snapshot.netApyPct,
    ...(snapshot.netApyPct !== undefined ? { positionApyPct: roundPct(snapshot.netApyPct) } : {}),
    lowestHealthFactor: snapshot.lowestHealthFactor ?? null,
    lowestHealthWhere: snapshot.lowestHealthWhere,
    lend: snapshot.lend.map((row) => ({
      symbol: row.symbol,
      amount: row.amount,
      valueUsd: cents(row.valueUsd),
      ...earnRate(row),
      // The app's word: an Earn row is deposited, never "supplied".
      state: "deposited",
    })),
    borrow: snapshot.borrow.flatMap((row) => [
      {
        symbol: row.pair,
        valueUsd: cents(row.collateralUsd),
        state: "collateral",
        venue: row.venue,
        ...(row.marketId ? { marketId: row.marketId } : {}),
        ...lendsOf(row),
      },
      ...row.debts.map((debt) => ({
        symbol: debt.symbol,
        ...owedInToken(snapshot, debt.symbol, debt.usd),
        valueUsd: cents(debt.usd),
        state: "debt",
        ...debtRate(row, debt),
        venue: row.venue,
        ...(row.marketId ? { marketId: row.marketId } : {}),
        ...(debt.assetId ? { assetId: debt.assetId } : {}),
      })),
    ]),
    umbrella: (snapshot.umbrella ?? []).map((row) => ({
      symbol: row.symbol,
      amount: row.amount,
      valueUsd: cents(row.valueUsd),
      state: row.inCooldown ? "staked, in cooldown" : "staked",
    })),
    liquid: snapshot.wallet.map((row) => ({
      symbol: row.symbol,
      amount: row.amount,
      valueUsd: cents(row.valueUsd),
      state: "available",
    })),
    loops: positionsOf(snapshot).loops,
    ...pledgeableOf(snapshot),
  }
}

const PRODUCT_WORDS = {
  lend: /\b(?:earn|lend(?:ing)?|deposits?|supplies|supplied|savings)\b/,
  borrow: /\b(?:borrows?|borrowing|loans?|debts?|collateral|pledged)\b/,
  loops: /\bloops?\b/,
  umbrella: /\b(?:umbrella|stakes?|staked|staking)\b/,
  liquid: /\b(?:wallet|liquid)\b/,
} as const
const PRODUCT_NAMES = { lend: "Earn", borrow: "Borrow", loops: "Leverage", umbrella: "Umbrella", liquid: "wallet" } as const
const LIST_WORDS = /\b(?:table|list|show|all|every|each|which|what are)\b/

export function asksOwnLoans(prompt: string): boolean {
  const named =
    /\b(?:my|our)\b.{0,30}\b(?:loans?|debts?|borrowings?|borrows)\b/i.test(prompt) || (OWN_WORDS.test(prompt) && BORROW_WORDS.test(prompt))
  const lists = /\b(?:list|show|all|every|each|which|what|just|only|table)\b/i.test(prompt) || !/[a-z]{3}/i.test(prompt) || BORROW_WORDS.test(prompt)
  return (
    named &&
    lists &&
    !/(?<!\p{L})(?:puis|peux|pourrai\p{L}*|puedo|podr\p{L}*|posso|kann|könnte\p{L}*|kan|kun|bisa|dapat|могу|можно|garant\p{L}*|colat\p{L}*|collat\p{L}*|sicherheit\p{L}*|onderpand|teminat\p{L}*|jaminan|agunan|залог\p{L}*|يمكن\p{L}*|أستطيع|ضمان\p{L}*|सकता|सकती|जमानत)(?!\p{L})|abilir|ebilir|可以|能借|还能|多少能|できる|られ|수 있|抵押|担保|담보/iu.test(prompt) &&
    !/\b(?:cheap\w*|lower|other|elsewhere|markets?|compar\w*|better|best|refinanc\w*|against|if|could|can|more|another|repay|close|health|risk\w*|liquidat\w*|collateral|lps?|loops?|earn|deposits?|portfolio|positions?|net value)\b/i.test(prompt)
  )
}

export function portfolioForQuestion<T extends Record<string, unknown>>(payload: T, prompt: string): T {
  const text = prompt.toLowerCase()
  if (asksOwnLoans(prompt)) {
    const debts = Array.isArray(payload.borrow) ? (payload.borrow as Array<{ state?: unknown }>).filter((row) => row.state === "debt") : []
    const { unpledgedLps: _lps, unpledgedLpTotals: _totals, ...rest } = payload
    return {
      ...rest,
      lend: [],
      umbrella: [],
      liquid: [],
      borrow: debts,
      focus:
        "Only the loans are listed, as asked: borrow holds each Borrow debt (venue is its Spoke) and loops each Leverage position's debt (debtSymbol, owed, spoke). Give each one's token, amount, borrowApyPct with riskPremiumPct as the premium on top, and Spoke. Totals are the whole portfolio's.",
    } as unknown as T
  }
  if (!LIST_WORDS.test(text)) return payload
  const named = (Object.keys(PRODUCT_WORDS) as Array<keyof typeof PRODUCT_WORDS>).filter((key) => PRODUCT_WORDS[key].test(text))
  const focus = named.length === 1 ? named[0]! : null
  if (!focus || !Array.isArray(payload[focus])) return payload
  const rows = Object.fromEntries(
    (Object.keys(PRODUCT_WORDS) as Array<keyof typeof PRODUCT_WORDS>).flatMap((key) =>
      key !== focus && Array.isArray(payload[key]) ? [[key, []]] : [],
    ),
  )
  const { unpledgedLps: _lps, unpledgedLpTotals: _totals, ...rest } = payload
  return {
    ...(focus === "borrow" ? payload : rest),
    ...rows,
    focus: `Only the ${PRODUCT_NAMES[focus]} rows are listed, as asked; totals are the whole portfolio's.`,
  } as unknown as T
}

/** The Borrow account a question names by its pair ("my weETH/WETH"), when exactly one does. */
export function namedBorrowAccount(snapshot: SandboxSnapshot, prompt: string): BorrowAccount | null {
  const text = prompt.toLowerCase()
  const named = snapshot.borrow.filter((row) => (row.collateralUsd > 0 || row.debtUsd > 0) && writesPair(text, row.pair))
  return named.length === 1 ? named[0]! : null
}

/** The token a named account's next borrow is in: the one it owes most of, else the one the question names that it lends, else the only one it lends. */
function nextBorrowToken(row: BorrowAccount, prompt: string): string | undefined {
  const owed = borrowAccountToken(row)
  if (owed) return owed
  const lends = row.lends ?? []
  const words = new Set(prompt.toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter(Boolean).map(plainSymbol))
  return lends.find((symbol) => words.has(plainSymbol(symbol))) ?? (lends.length === 1 ? lends[0] : undefined)
}

/** One Borrow account's own figures, in the shape of the whole account's: the account a question names. */
function accountFigures(snapshot: SandboxSnapshot, row: BorrowAccount, prompt: string) {
  const collateralValueUsd = cents(row.collateralUsd)
  const totalBorrowedUsd = cents(row.debtUsd)
  const availableBorrowCapacityUsd = cents(row.availableUsd)
  const token = nextBorrowToken(row, prompt)
  const available = token ? owedInToken(snapshot, token.toUpperCase(), availableBorrowCapacityUsd).owed : undefined
  const market = snapshot.markets?.find((entry) => entry.collateral && entry.maxLtvPct !== undefined && samePair(entry.collateral, row.pair))
  return {
    pair: row.pair,
    availableBorrowCapacityUsd,
    ...(available ? { availableBorrowCapacity: available } : {}),
    healthFactor: row.healthFactor ?? null,
    totalBorrowedUsd,
    borrowCapacityUsd: cents(totalBorrowedUsd + availableBorrowCapacityUsd),
    collateralValueUsd,
    currentLtv: collateralValueUsd > 0 ? totalBorrowedUsd / collateralValueUsd : 0,
    ...(market ? { maxLtvPct: withShownMaxLtv(market).maxLtvPct } : {}),
  }
}

export function sandboxBorrowCapacity(snapshot: SandboxSnapshot, prompt = "") {
  const named = namedBorrowAccount(snapshot, prompt)
  return {
    ...sandboxBase(snapshot),
    ...(named
      ? {
          capacity: accountFigures(snapshot, named, prompt),
          accountCapacity: borrowFigures(snapshot),
          capacityNote: `capacity is the ${named.pair} Borrow account's own, as asked; accountCapacity is the whole account's, its Leverage positions included.`,
        }
      : { capacity: borrowFigures(snapshot) }),
    ...positionsOf(snapshot),
    ...pledgeableOf(snapshot),
  }
}

/** The position nearest liquidation across Borrow accounts and Loops alike, as the Portfolio's lowest health factor counts them. */
export function closestToLiquidation(snapshot: SandboxSnapshot): { product: "borrow" | "loop" | null; pair: string; healthFactor: number } | null {
  const rows = [
    ...snapshot.borrow.filter((row) => row.debtUsd > 0).map((row) => ({ product: "borrow" as const, pair: row.pair, healthFactor: row.healthFactor })),
    ...snapshot.loops.map((row) => ({ product: "loop" as const, pair: row.pair, healthFactor: row.healthFactor })),
  ].flatMap((row) => (typeof row.healthFactor === "number" && Number.isFinite(row.healthFactor) ? [{ ...row, healthFactor: row.healthFactor }] : []))
  const lowest = rows.reduce<(typeof rows)[number] | null>((best, row) => (best === null || row.healthFactor < best.healthFactor ? row : best), null)
  const hero = snapshot.lowestHealthFactor
  // Two decimals, as the card and the Portfolio show it (an answer read "1.7878012296701364" beside the card's 1.79).
  const shown = (value: number) => Math.round(value * 100) / 100
  if (typeof hero === "number" && Number.isFinite(hero) && snapshot.lowestHealthWhere && (lowest === null || hero < lowest.healthFactor - 0.005)) {
    return { product: null, pair: snapshot.lowestHealthWhere, healthFactor: shown(hero) }
  }
  return lowest && { ...lowest, healthFactor: shown(lowest.healthFactor) }
}

export function sandboxPositionRisk(snapshot: SandboxSnapshot) {
  return {
    ...sandboxBase(snapshot),
    engine: { borrow: borrowFigures(snapshot) },
    lowestHealthFactor: snapshot.lowestHealthFactor ?? null,
    lowestHealthWhere: snapshot.lowestHealthWhere,
    closestToLiquidation: closestToLiquidation(snapshot),
    ...positionsOf(snapshot),
  }
}

/** Lend's figures; with a window, a simple estimate of the yield over it at each supply's current APY. */
export function sandboxEngineSnapshot(snapshot: SandboxSnapshot, lendProjectionDays?: number) {
  const days =
    typeof lendProjectionDays === "number" && lendProjectionDays > 0 ? Math.min(lendProjectionDays, 3650) : undefined
  const projected =
    days === undefined
      ? undefined
      : cents(sum(snapshot.lend.map((row) => (row.valueUsd * (row.apyPct ?? 0) * days) / 100 / 365)))
  return {
    ...sandboxBase(snapshot),
    summary: {
      ...(days === undefined
        ? {}
        : { lendProjectionDays: days, lendProjectedYieldUsd: projected, projectionMethod: "current APY, not compounded" }),
      lendPrincipalUsd: cents(snapshot.suppliedUsd),
      lendNetApyPct: earnNetApyPct(snapshot),
      borrowedUsd: cents(snapshot.borrowedUsd),
      lowestHealthFactor: snapshot.lowestHealthFactor ?? null,
    },
    lend: sandboxPortfolio(snapshot).lend,
  }
}

type SandboxMarketRow = NonNullable<SandboxSnapshot["markets"]>[number]

const MARKET_ROWS_SHOWN = 8
export const MARKET_ROWS_MAX = SANDBOX_SNAPSHOT_LIMITS.rows

function symbolScore(symbols: readonly string[], words: ReadonlySet<string>): number {
  let score = 0
  for (const symbol of symbols) {
    if (words.has(symbol)) score += 2
    else {
      const family = Object.values(SHOCK_ALIASES).find((list) => list.includes(symbol))
      if (family?.some((member) => words.has(member))) score += 1
    }
  }
  return score
}

export function sandboxMarkets(snapshot: SandboxSnapshot, prompt: string) {
  if (snapshot.source === "wallet" || !snapshot.markets?.length) return null
  if (asksUmbrellaRates(prompt)) return { ...sandboxBase(snapshot), ...umbrellaRatesAnswer(snapshot), providerData: [] }
  const answer = marketRowsAnswer(snapshot.markets, prompt, "Sandbox markets, as the user's Sandbox shows them.")
  return {
    ...sandboxBase(snapshot),
    ...answer,
    note: [...answer.note, ...umbrellaEarnNote(snapshot.umbrellaReserves ?? snapshot.umbrella ?? [], prompt)],
    providerData: [],
  }
}

export function pageMarketsAnswer(rows: readonly SandboxMarketRow[], prompt: string, snapshot?: SandboxSnapshot) {
  // Umbrella's stake markets are quoted in words and never listed as a market: they are no Earn, Borrow or Loop row.
  const stakes = rows.flatMap((row) => (row.kind === "umbrella" ? [{ symbol: row.name, apyPct: row.supplyApyPct }] : []))
  const umbrella = umbrellaRatesAnswer(snapshot, stakes)
  if (asksUmbrellaRates(prompt)) return { pageRows: true as const, dataSource: "onchain" as const, ...umbrella }
  const markets = stakes.length ? rows.filter((row) => row.kind !== "umbrella") : rows
  const answer = marketRowsAnswer(markets, prompt, "Avana's markets on this network, as its Borrow, Earn and Leverage pages show them.")
  const earnsToo = umbrellaEarnNote(stakes.length ? stakes : (snapshot?.umbrellaReserves ?? snapshot?.umbrella ?? []), prompt)
  return {
    pageRows: true as const,
    dataSource: "onchain" as const,
    ...answer,
    ...(stakes.length || earnsToo.length
      ? {
          note: [
            ...answer.note,
            ...(stakes.length && !earnsToo.length ? [`Umbrella's reward APY for each token, as the Umbrella page shows it: ${umbrellaRatesLine(stakes)}.`] : []),
            ...earnsToo,
          ],
        }
      : {}),
  }
}

/**
 * Each asset an LP's venues lend against it, as the page rows carry them (its venue, the LP pledged there and what the
 * asset has left to lend): saved with the answer so the app can show a venue's figures beside a table of the LP's venues
 * the reply writes, in the viewer's currency. Never read by the model.
 */
export function lpVenueRows(rows: readonly SandboxMarketRow[]) {
  return rows
    .filter((row) => row.kind === "borrow" && row.collateral && row.spoke)
    .slice(0, MARKET_ROWS_MAX)
    .map((row) => ({
      collateral: row.collateral!,
      venueLabel: `${row.spoke!} · ${row.collateral!}`,
      name: row.name,
      ...(row.pledgedUsd !== undefined ? { pledgedUsd: cents(row.pledgedUsd) } : {}),
      ...(row.availableUsd !== undefined ? { availableUsd: cents(row.availableUsd) } : {}),
    }))
}

/**
 * "Show me the LP venues on Avana with how much is available and pledged in each": the market's venues, as the Borrow
 * page groups them, never the asker's own Borrow positions (that answer listed their three positions).
 */
export const asksLpVenues = (prompt: string): boolean =>
  /\b(?:lp|liquidity|collateral)\s+venues?\b|\bvenues?\b[^.?!]{0,60}\b(?:lps?|pledg\w*)\b|\blps?\b[^.?!]{0,60}\bvenues?\b/i.test(prompt) &&
  !/\b(?:my|mine|our|ours)\b/i.test(prompt)

/** Each LP venue once with what it has left to lend and the LP pledged there, for a question about the venues themselves. */
export function lpVenuesAnswer(rows: readonly SandboxMarketRow[], borrowable: readonly string[] = []) {
  const venues = rows.filter((row) => row.kind === "borrow" && row.collateral && row.spoke).slice(0, MARKET_ROWS_MAX)
  return {
    pageRows: true as const,
    dataSource: "onchain" as const,
    note: [
      `Avana's LP venues on this network, as the Borrow page groups them: ${venues.length} rows, each one LP market on its venue (the Spoke). pledgedUsd is the LP pledged there (the page's "Total Pledged") and availableUsd what that venue still has to lend against it (the page's "Available"). These are the market's figures, never the user's own positions: do not list their positions.${borrowTotalsNote(rows)}`,
      'Answer with one line, then one markdown table, one row a venue and LP: its first cell the venue then the LP ("Uniswap v4 Stable · USDC / USDT"), then Available and Total Pledged in dollars. List every row.',
      ...(borrowable.length ? [`The tokens the Borrow markets lend: ${joinedNames(borrowable)}.`] : []),
    ],
    markets: venues.map((row) => ({
      kind: row.kind,
      scope: "pool" as const,
      slug: row.slug,
      name: row.name,
      symbol: row.name,
      venueLabel: `${row.spoke!} · ${row.collateral!}`,
      collateral: row.collateral!,
      ...(row.pledgedUsd !== undefined ? { pledgedUsd: cents(row.pledgedUsd) } : {}),
      ...(row.availableUsd !== undefined ? { availableUsd: cents(row.availableUsd) } : {}),
      ...(appMarketPath(row.path) ? { path: appMarketPath(row.path) } : {}),
    })),
  }
}

/** A markdown table as the app finds one in a reply: two or more lines in a row that start and end with "|". */
const WRITTEN_TABLE = /(?:^[ \t]*\|.*\|[ \t]*(?:\r?\n|$)){2,}/gm
/** A name as the app compares venue names: letters and digits only, lower case. */
const nameKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "")

/** The first cell of each row under a table's header the reply writes, as the app reads a venue's name from it. */
export function tableRowNames(text: string): string[] {
  return [...text.matchAll(WRITTEN_TABLE)].flatMap(([block]) =>
    block
      .replace(/\r?\n$/, "")
      .split(/\r?\n/)
      .slice(2)
      .map((line) => {
        const cell = line.trim().replace(/^\|/, "").split("|")[0] ?? ""
        return nameKey(cell.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`_]/g, "").split("·")[0]!)
      })
      .filter(Boolean),
  )
}

/**
 * The LP venue rows a reply's own tables name (a row starts with the venue's name, "Uniswap v3 Stable"): only those are
 * saved with the answer, for the app's Available and Total Pledged columns beside that table. A reply with no such
 * table saves none.
 */
export function lpVenuesNamedIn<T extends { venueLabel: string }>(rows: readonly T[], reply: string): T[] {
  const names = tableRowNames(reply)
  if (!names.length) return []
  return rows.filter((row) => {
    const spoke = nameKey(row.venueLabel.split(" · ")[0] ?? "")
    return spoke !== "" && names.some((name) => name.startsWith(spoke))
  })
}

/** Whether a saved read already holds an LP's venue rows (a market row with its collateral). */
export function holdsLpVenues(payload: unknown): boolean {
  const markets = payload && typeof payload === "object" ? (payload as { markets?: unknown }).markets : undefined
  return Array.isArray(markets) && markets.some((row) => Boolean(row && typeof row === "object" && (row as { collateral?: unknown }).collateral))
}

export const asksUmbrellaRates = (prompt: string) =>
  /\bumbrella\b/i.test(prompt) && !/\b(?:earn|borrow\w*|loops?|looping|deposits?|lend\w*|spokes?)\b/i.test(prompt)

type UmbrellaRate = { symbol: string; apyPct?: number }

const umbrellaRatesLine = (rows: readonly UmbrellaRate[]) =>
  rows.flatMap((row) => (row.apyPct === undefined ? [] : [`${row.symbol} ${row.apyPct.toFixed(2)}%`])).join(", ")

const EARNING_WORDS = /\b(?:apys?|yields?|earn\w*|interest|returns?|deposit\w*|suppl\w*|lend\w*|sav(?:e|ing|ings)|stak\w*|passive income)\b/i

/** "Best APY on USDC", "where does my USDC earn most": a question about where a token earns, in any language. */
export const asksWhereToEarn = (prompt: string): boolean =>
  (EARNING_WORDS.test(prompt) || DEPOSIT_WORDS.test(prompt) || RATE_WORDS.test(prompt)) &&
  !/\b(?:borrow\w*|loans?|debts?|loops?|looping|leverage)\b/i.test(prompt) &&
  !BORROW_WORDS.test(prompt)

/**
 * Umbrella beside Earn when a question asks where a token earns: staking it in Umbrella pays its Umbrella APY, so a
 * ranking of where USDC earns most names Umbrella USDC too (it was left out for Earn's 2.42% +0.55% alone).
 */
export function umbrellaEarnNote(stakes: readonly UmbrellaRate[], prompt: string): string[] {
  const known = stakes.filter((row) => row.apyPct !== undefined)
  if (!known.length || !asksWhereToEarn(prompt) || asksUmbrellaRates(prompt)) return []
  const words = new Set(prompt.toLowerCase().split(/[^\p{L}\p{N}.]+/u).filter(Boolean).map(plainSymbol))
  const named = known.filter((row) => words.has(plainSymbol(row.symbol)))
  return [
    `Umbrella is another place to earn on a token: staking it in Umbrella pays its Umbrella APY (${umbrellaRatesLine(named.length ? named : known)}). When they ask where a token earns the most or for its best APY, rank its Umbrella APY with its Earn rows (an Earn row pays supplyApyPct and riskPremiumPct together) and name each place with its rate, the highest first, whatever language they ask in. ${EARN_RATE_WORDS}`,
  ]
}

function umbrellaRatesAnswer(
  snapshot?: SandboxSnapshot,
  stakes: readonly UmbrellaRate[] = [],
): { note: string[]; markets: ReturnType<typeof marketRowsAnswer>["markets"] } {
  const listed = stakes.length ? stakes : snapshot?.umbrellaReserves?.length ? snapshot.umbrellaReserves : (snapshot?.umbrella ?? [])
  const known = listed.filter((row) => row.apyPct !== undefined)
  return {
    note: [
      known.length
        ? `Umbrella's APY for each token, as the Umbrella page shows it: ${umbrellaRatesLine(known)}. Answer with these alone, never with Earn rates.`
        : "Umbrella's APYs are not in this turn's data. Say in one sentence that the Umbrella page shows each token's APY. Never give an Earn, Borrow or Leverage rate in their place, and never offer a follow-up question that asks for them.",
    ],
    markets: [],
  }
}

/** Throws unless the page rows are few, their labels short and every figure finite (as a snapshot's markets). */
export function assertPageMarketsBounds(rows: readonly SandboxMarketRow[]): void {
  const snapshot: SandboxSnapshot = {
    asOf: 0,
    netValueUsd: 0,
    walletUsd: 0,
    suppliedUsd: 0,
    borrowedUsd: 0,
    availableToBorrowUsd: 0,
    wallet: [],
    lend: [],
    borrow: [],
    loops: [],
    markets: [...rows],
  }
  assertSandboxSnapshotBounds(snapshot)
}

const pairTokens = (pair: string) =>
  pair
    .split(/[/\-–]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)

function samePair(loop: string, collateral: string): boolean {
  const a = pairTokens(loop).map(plainSymbol).sort()
  const b = pairTokens(collateral).map(plainSymbol).sort()
  return a.length === b.length && a.every((token, index) => token === b[index])
}

function namesPairAsMarket(text: string, pair: string): boolean {
  if (/\b(?:lps?|pools?|pair|against|collateral|pledged?)\b/.test(text)) return true
  return writesPair(text, pair)
}

/** The text writes the pair itself ("weeth/weth", "WETH - weETH"), either way round; WETH and ETH count as one. */
function writesPair(text: string, pair: string): boolean {
  const [a, b] = pairTokens(pair).map((token) => plainSymbol(token).replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`))
  if (!a || !b) return false
  const plain = text.replace(/\bw(eth|btc)\b/g, "$1")
  return new RegExp(`(?:^|[^a-z0-9])(?:${a}\\s*[/\\-–]\\s*${b}|${b}\\s*[/\\-–]\\s*${a})(?:$|[^a-z0-9])`).test(plain)
}

export function asksDepositRate(text: string): boolean {
  return /\b(?:deposit|supply|lending|earn)(?:s|ing)?\s+(?:apys?|rates?|yields?|markets?|interest)\b|\b(?:deposited|supplied)\b/i.test(text)
}

const earnInAll = (row: SandboxMarketRow) => (row.supplyApyPct ?? 0) + (row.riskPremiumPct ?? 0)

/** How every answer states a deposit APY: as the Earn page shows it, the base APY with its risk premium beside it. One answer said 2.42% and another 2.97% (the two added) for the same market. */
export const EARN_RATE_WORDS =
  'State a deposit APY as the Earn page shows it: supplyApyPct as the deposit APY with riskPremiumPct beside it as "+X%" ("2.42% +0.55%"), never the two added into one figure, in every answer.'

/** An Earn row's rate as the Earn page writes it ("USDC 2.42% +0.55%"). */
const earnRateWords = (row: SandboxMarketRow) =>
  `${row.name} ${(row.supplyApyPct ?? 0).toFixed(2)}%${row.riskPremiumPct !== undefined && row.riskPremiumPct >= 0.005 ? ` +${row.riskPremiumPct.toFixed(2)}%` : ""}`

/** Dollars to the cent: an amount of $1,000 or more with no cents drops its ".00", or the reply repeats it. */
const wholeUsd = (usd: number) =>
  `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/(,\d{3})\.00$/, "$1")}`

/** The Earn list's totals, over every market and never the rows listed ("total deposits in Earn?" was answered with the sum of eight rows, $55.58M, beside the page's $63.43M). */
function earnTotalsNote(rows: readonly SandboxMarketRow[]): string {
  const row = rows.find((entry) => entry.kind === "earn" && entry.listCount !== undefined && entry.listSuppliedUsd !== undefined)
  if (!row) return rows.some((entry) => entry.kind === "earn") ? " These may be only a part of the Earn markets: never state a total or a count for Earn from them." : ""
  return ` Earn in all, as the Earn page counts it: ${row.listCount} markets, ${wholeUsd(row.listSuppliedUsd!)} deposited${row.listBorrowedUsd !== undefined ? ` and ${wholeUsd(row.listBorrowedUsd)} borrowed` : ""}. Quote these for any Earn total, and never add up the listed rows.`
}

/** The Borrow page's "Collateral pledged" header, over every LP market and never the rows listed: a Borrow row's `listSuppliedUsd`. */
function borrowTotalsNote(rows: readonly SandboxMarketRow[]): string {
  const row = rows.find((entry) => entry.kind === "borrow" && entry.listSuppliedUsd !== undefined)
  if (!row) return ""
  return ` Borrow in all, as the Borrow page's header shows it: ${wholeUsd(row.listSuppliedUsd!)} of collateral pledged. Quote it for the total collateral or LPs pledged, and never add up the rows' pledgedUsd.`
}

/** "Stablecoin loops", "the best stable loop": the Loop page's Stable Loops, never a pick among the loops of one token. */
const STABLE_WORDS = /\bstable(?:coin)?s?\b|\bstable[- ]?loops?\b/
const STABLECOINS = new Set(["usdc", "usdt", "dai", "gho", "eurc", "usds", "crvusd", "frax", "lusd", "pyusd", "usde", "tusd"])
export const STABLE_LOOPS = "Stable Leverage"

/** A loop on two stablecoins: the Loop page's Stable Loops, or, on a row without its section, one whose two tokens are stablecoins. */
export function isStablecoinLoop(row: Pick<SandboxMarketRow, "kind" | "name" | "category">): boolean {
  if (row.kind !== "loop") return false
  if (row.category === STABLE_LOOPS) return true
  const symbols = pairSymbols(row.name)
  return symbols.length === 2 && symbols.every((symbol) => STABLECOINS.has(symbol))
}

/** Only an address inside the app's own market pages is passed on as a link (a Leverage page's older `/loop/…` one too: the app opens it at today's). */
const APP_MARKET_PATH = /^\/(?:earn|borrow|leverage|loop)\/[a-z0-9.\-/]+(?:\?borrow=[a-z0-9.\-]+)?$/i
export const appMarketPath = (path: string | undefined): string | undefined => (path && APP_MARKET_PATH.test(path) && !path.includes("..") ? path : undefined)

const NOTE_NAMES_MAX = 900

/** Names joined for one note, cut whole before the length the model reads. */
function joinedNames(names: readonly string[]): string {
  let text = ""
  for (const [index, name] of names.entries()) {
    if (text.length + name.length > NOTE_NAMES_MAX) return `${text}, and ${names.length - index} more`
    text += `${text ? ", " : ""}${name}`
  }
  return text
}

const riskPremiumOf = (row: SandboxMarketRow) => row.riskPremiumPct ?? row.riskPremiumMinPct ?? 0
const maxLtvOf = (row: SandboxMarketRow) => withShownMaxLtv({ maxLtvPct: row.maxLtvPct, liquidationThresholdPct: row.liquidationThresholdPct }).maxLtvPct ?? 0
const lpKey = (row: SandboxMarketRow) => `${row.spoke ?? ""}|${row.collateral ?? ""}`

/** Each LP market once, the lowest risk first: the highest Max LTV, then the lowest risk premium. */
function safestLpRows(rows: readonly SandboxMarketRow[]): SandboxMarketRow[] {
  const sorted = rows
    .filter((row) => row.collateral && maxLtvOf(row) > 0)
    .sort((a, b) => maxLtvOf(b) - maxLtvOf(a) || riskPremiumOf(a) - riskPremiumOf(b))
  return [...new Map([...sorted].reverse().map((row) => [lpKey(row), row])).values()].reverse()
}

function safestLpNote(rows: readonly SandboxMarketRow[]): string {
  const best = maxLtvOf(rows[0]!)
  const top = rows.filter((row) => maxLtvOf(row) === best)
  return `The lowest-risk LP is the one with the highest Max LTV, then the lowest risk premium. Of the LP markets here the highest Max LTV is ${best}%: ${joinedNames(top.map((row) => [row.collateral, row.spoke].filter(Boolean).join(" on ")))}. Answer with these and their Max LTV. A lower Max LTV marks a riskier LP: never name one as the safest.`
}

const STABLE_IN_ANY_LANGUAGE = /(?<!\p{L})(?:e?st[aá]b\p{L}*|est[aá]ve\p{L}*|стейбл\p{L}*|стабил\p{L}*)|稳定|穩定|ステーブル|스테이블/iu

/** The premium a borrower pays on each Spoke row listed, in words: the figures stand in the note itself. */
function premiumNotes(rows: readonly SandboxMarketRow[], prompt: string): string[] {
  const priced = rows.filter((row) => row.kind === "borrow" && (row.riskPremiumPct !== undefined || row.riskPremiumMaxPct !== undefined))
  const stable = STABLE_IN_ANY_LANGUAGE.test(prompt) ? priced.filter((row) => /\bstable\b/i.test(row.spoke ?? "")) : []
  const figure = (row: SandboxMarketRow) =>
    row.riskPremiumMinPct !== undefined && row.riskPremiumMaxPct !== undefined
      ? `+${row.riskPremiumMinPct.toFixed(2)}% to +${row.riskPremiumMaxPct.toFixed(2)}%`
      : `+${(row.riskPremiumPct ?? 0).toFixed(2)}%`
  const lines = (stable.length ? stable : priced).map((row) => `${row.name} on ${row.spoke ?? "Borrow"}${row.collateral ? ` against ${row.collateral}` : ""} ${figure(row)}`)
  if (!lines.length) return []
  return [
    `They ask for the borrow risk premium, and it is here${stable.length ? ", for the Spokes that take stable LPs" : ""}: ${joinedNames(lines)}. Answer with these figures, whatever language they ask in, and never say there is no data for it. A range depends on the LP pledged.`,
  ]
}

function marketRowsAnswer(rows: readonly SandboxMarketRow[], prompt: string, source: string) {
  const text = prompt.toLowerCase()
  const words = new Set(text.split(/[^a-z0-9.]+/).filter(Boolean))
  const wantsLoop = /\b(?:loops?|looping|leverage|multipl\w*)\b|(?<!\p{L})(?:boucles?|apalancamiento|levier|hebel\p{L}*|hefboom|alavancagem|kaldıraç\p{L}*|петл\p{L}*|плеч\p{L}*|الرافعة|लूप)(?!\p{L})|循环|循環|杠杆|槓桿|ループ|レバレッジ|루프|레버리지/u.test(text)
  // A risk premium is what a borrower pays: asked about one without a word for depositing, the question is about borrowing.
  const premiumAsked = asksBorrowPremium(text)
  const wantsBorrow = !wantsLoop && (premiumAsked || /\b(?:borrow\w*|debt|loans?|draw cap|cheapest|spokes?)\b/.test(text) || BORROW_WORDS.test(text))
  const wantsYield = (/\b(?:earn\w*|yields?|apy|supply|supplying|deposit\w*|lend\w*|interest)\b/.test(text) || DEPOSIT_WORDS.test(text)) && !wantsBorrow
  const kindWanted = wantsLoop ? "loop" : wantsBorrow ? "borrow" : wantsYield ? "earn" : null
  const loopByCost = /\b(?:cheapest|lowest|cheaper)\b/.test(text)
  const loopBorrowApy = (row: SandboxMarketRow) => row.borrowApyPct ?? row.borrowAprPct
  const loopCost = (row: SandboxMarketRow) => {
    const base = loopBorrowApy(row)
    return base === undefined ? Number.POSITIVE_INFINITY : base + (row.riskPremiumPct ?? 0)
  }
  const rate = (row: SandboxMarketRow) =>
    row.kind === "earn"
      ? -earnInAll(row)
      : row.kind === "loop"
        ? loopByCost || row.netApyPct === undefined
          ? loopCost(row)
          : -row.netApyPct
        : (row.borrowApyPct ?? row.borrowAprPct ?? Number.POSITIVE_INFINITY)
  const scored = rows
    .map((row, index) => {
      const named =
        symbolScore(row.kind === "loop" ? pairSymbols(row.name) : [row.name.toLowerCase()], words) +
        (row.collateral ? symbolScore(pairSymbols(row.collateral), words) : 0)
      const kind = kindWanted && row.kind === kindWanted ? 1 : 0
      const spokeWords = (row.spoke ?? "").toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
      const spokeNamed = spokeWords.length > 0 && spokeWords.every((word) => words.has(word)) ? 1 : 0
      // A row of another kind that names the token ("cbBTC / WBTC" Loop, the WBTC Earn row) never outranks the kind asked for: "the cheapest place to borrow WBTC" listed two Loop pairs above the WBTC Spokes.
      return { row, index, named: kindWanted && !kind ? Math.min(named, 1) : named, exact: named, kind, spokeNamed }
    })
    .sort((a, b) => b.named - a.named || b.kind - a.kind || b.spokeNamed - a.spokeNamed || rate(a.row) - rate(b.row) || a.index - b.index)
  // Every row the question names (of the kind it asks, if any) is listed: "USDC rates" showed 7 of the 16 USDC Spokes under an 8-row cut. Otherwise the best 8.
  const wantsAll = kindWanted !== null && /\b(?:all|every|each|spokes|loops|markets|assets|tokens|list|how many)\b/.test(text)
  // A token named elsewhere in the question never narrows the Loops ("best Loop" said USDC / WETH 17.85% while the Loop page's top was USDT / WETH 20.12%); a Borrow or Earn question that names its token stays that token's ("the cheapest WBTC").
  const superlative = /\b(?:best|top|highest|lowest|cheapest|biggest|largest|most|least|rank\w*)\b/.test(text)
  // Every Loop on two stablecoins, whatever token each borrows, the Loop page's Stable Loops first: "the best loop for stablecoins" said USDC / GHO 22.81% beside USDC / USDT at 26.23%.
  const byLoopRate = (a: (typeof scored)[number], b: (typeof scored)[number]) => rate(a.row) - rate(b.row) || a.index - b.index
  const safest = asksSafestLp(prompt) ? safestLpRows(rows) : []
  const stableLoops =
    !safest.length && kindWanted === "loop" && STABLE_WORDS.test(text)
      ? [
          ...scored.filter((entry) => entry.row.kind === "loop" && entry.row.category === STABLE_LOOPS).sort(byLoopRate),
          ...scored.filter((entry) => entry.row.category !== STABLE_LOOPS && isStablecoinLoop(entry.row)).sort(byLoopRate),
        ]
      : []
  const wholeKind =
    !safest.length &&
    kindWanted !== null &&
    (superlative || stableLoops.length > 0) &&
    (kindWanted === "loop" || !scored.some((entry) => entry.row.kind === kindWanted && entry.exact > 0))
  const collateralRows = wholeKind ? [] : scored.filter((entry) => entry.row.collateral && entry.exact > 0)
  const oneMarket = collateralRows.length > 0 && namesPairAsMarket(text, collateralRows[0]!.row.collateral!)
  // A Leverage question about a pair is answered from its Leverage markets: the Borrow Spokes that take the pair's LP are listed only when it has none.
  const loopsOfPair = oneMarket && kindWanted === "loop" ? scored.filter((entry) => entry.row.kind === "loop" && samePair(entry.row.name, collateralRows[0]!.row.collateral!)) : []
  const relevant = safest.length
    ? safest.flatMap((row) => scored.filter((entry) => entry.row === row))
    : stableLoops.length
    ? stableLoops
    : oneMarket
    ? loopsOfPair.length ? loopsOfPair : collateralRows
    : wholeKind
      ? [
          ...scored.filter((entry) => entry.row.kind === kindWanted).sort((a, b) => rate(a.row) - rate(b.row) || a.index - b.index),
          ...scored.filter((entry) => entry.named > 0 && entry.row.kind !== kindWanted),
        ]
      : scored.filter((entry) => (entry.named > 0 ? !kindWanted || entry.kind === 1 : wantsAll && entry.kind === 1))
  const cap = relevant.length > 0 && !safest.length ? MARKET_ROWS_MAX : MARKET_ROWS_SHOWN
  const shown = (relevant.length > 0 ? relevant : scored).slice(0, cap)
  const asksDeposit = !kindWanted || kindWanted === "earn" || /\b(?:earn\w*|yields?|supply|supplying|deposit\w*|lend\w*)\b/.test(text) || DEPOSIT_WORDS.test(text)
  const earnRows = !safest.length && (oneMarket ? asksDepositRate(text) : asksDeposit) ? scored.filter((entry) => entry.row.kind === "earn" && entry.exact >= 2 && !shown.includes(entry)) : []
  const ranked = earnRows.length ? [...shown.slice(0, Math.max(0, cap - earnRows.length)), ...earnRows] : shown
  const scopeOf = { borrow: "asset", earn: "lend", loop: "multiply", umbrella: "umbrella" } as const
  const usd = (key: string, value: number | undefined) => (value === undefined ? {} : { [key]: cents(value) })
  const loops = ranked.some(({ row }) => row.kind === "loop")
  const pledgeable = [
    ...new Map(ranked.flatMap(({ row }) => (row.spoke && row.collaterals?.length ? [[row.spoke, `${row.spoke}: ${row.collaterals.join(", ")}`] as const] : []))).values(),
  ]
  const earnRates = ranked.flatMap(({ row }) => (row.kind === "earn" && row.supplyApyPct !== undefined ? [earnRateWords(row)] : []))
  const kindName = { earn: "Earn", borrow: "Borrow", loop: "Leverage" } as const
  const counts = (["earn", "borrow", "loop"] as const).map((kind) => `${rows.find((row) => row.kind === kind && row.listCount !== undefined)?.listCount ?? rows.filter((row) => row.kind === kind).length} ${kindName[kind]}`).join(", ")
  return {
    // One entry a subject: each string the model reads is cut at 1,200 characters (`sanitizeAaveData`), and one long note lost its end.
    note: [
      `${source} In all there are ${counts} rows here and ${ranked.length} are listed: never call the listed ones all there are, or their number the total.${earnTotalsNote(rows)}${borrowTotalsNote(rows)}`,
      `drawCapUsd is a Spoke's draw cap: call it the draw cap. pledgedUsd is all the LP pledged in that row's collateral market (its Total Pledged); on a row with a collateral, lpFeeApyPct is that LP market's Fee APY, borrowedUsd its Total Borrowed and utilizationPct its Utilization, as its market page shows them, and assetBorrowedUsd what that row's token has borrowed on its Spoke. A Borrow row's borrowApyPct is the borrow APY the Borrow page shows (call it the borrow APY, never an APY) and riskPremiumPct the collateral risk premium it shows beside it as "+X%", or riskPremiumMinPct and riskPremiumMaxPct the range it shows when the premium depends on the collateral ("+0.51–2.54%"). An Earn row's supplyApyPct is its deposit APY (say "deposit APY", never "supply APY") and riskPremiumPct the part of it borrowers' risk premiums pay, shown beside it as "+X%".`,
      ...(safest.length ? [safestLpNote(safest)] : []),
      ...(premiumAsked ? premiumNotes(ranked.map(({ row }) => row), prompt) : []),
      ...(loops
        ? [
            "A Leverage row's netApyPct is the Net APY the Leverage list shows, at its targetLeverage (say both), and maxLtvPct its Max LTV. That is the market at its highest multiple, never what the user's own Leverage position earns: their position's own multiple and Net APY are in their positions. Its borrowApyPct is the base borrow APY the Leverage page shows and riskPremiumPct the \"+X%\" its risk premium adds beside it (\"5.02% APY + 1.30% risk premium\"): call it the borrow APY, never an APY. Its suppliedUsd is the market's deposits (its page's Total Deposits) and availableUsd what can still be borrowed: never call the available figure its size or deposits.",
            "A Leverage row's category is the Leverage page's section it is listed under (Stable Leverage, Blue-chip Leverage, Smart Leverage) and debt the token it borrows: one pair can be listed once for each token it borrows, so name the token when two rows share a pair.",
          ]
        : []),
      ...(ranked.some(({ row }) => appMarketPath(row.path))
        ? ["path is the market's page in the app. Each market you name or list links to it as a markdown link: [USDC / USDT](its path). Asked to open, show or link a market, give that link; never say you cannot open a page. Never write a path a row does not give."]
        : []),
      ...(stableLoops.length
        ? [
            `These are every Leverage market on two stablecoins, whatever token each borrows: the ${STABLE_LOOPS} markets first, best Net APY first, then any other Leverage market on two stablecoins. The best stablecoin Leverage market is the first row. Asked which are stablecoin Leverage markets, name every ${STABLE_LOOPS} row.`,
          ]
        : wholeKind
          ? [
              `Every ${kindWanted === "loop" ? "Leverage" : kindWanted === "earn" ? "Earn" : "Borrow"} market is listed, best first: the first one is the best of all of them. When the user names a token for it, the best is the first row holding that token.`,
            ]
          : []),
      ...(earnRates.length
        ? [`${EARN_RATE_WORDS} Earn is ranked by what a row pays in all, supplyApyPct and riskPremiumPct together, best first: ${earnRates.join(", ")}.`]
        : []),
      ...(pledgeable.length ? ["The LPs that can be pledged to borrow on each Spoke follow; name these when asked which LP is needed.", ...pledgeable] : []),
    ],
    markets: ranked.map(({ row }) => ({
      kind: row.kind,
      scope: scopeOf[row.kind],
      slug: row.slug,
      name: row.name,
      symbol: row.name,
      // The pool on every collateral row ("Uniswap v3 Stable · GHO / USDC"), so two rows never read alike.
      ...(row.spoke || row.collateral ? { venueLabel: [row.spoke, row.collateral].filter(Boolean).join(" · ") } : {}),
      ...(row.collateral ? { collateral: row.collateral } : {}),
      // A collateral row's supplyApyPct is its LP market's Fee APY, as that market's page shows it.
      ...(row.collateral && row.kind === "borrow" && row.supplyApyPct !== undefined ? { lpFeeApyPct: row.supplyApyPct } : {}),
      // Max LTV as the pages show it (never the raw collateral factor), and "Liquidation at".
      ...withShownMaxLtv({
        ...(row.maxLtvPct !== undefined ? { maxLtvPct: row.maxLtvPct } : {}),
        ...(row.liquidationThresholdPct !== undefined ? { liquidationThresholdPct: row.liquidationThresholdPct } : {}),
      }),
      ...(row.kind === "earn"
        ? {
            ...(row.supplyApyPct !== undefined ? { supplyApyPct: row.supplyApyPct } : {}),
            ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
          }
        : row.kind === "loop"
          ? {
              ...(row.netApyPct !== undefined ? { netApyPct: row.netApyPct, apyPct: row.netApyPct } : {}),
              ...(row.targetLeverage !== undefined ? { targetLeverage: row.targetLeverage } : {}),
              ...(loopBorrowApy(row) !== undefined ? { borrowApyPct: loopBorrowApy(row) } : {}),
              ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
              ...(row.category ? { category: row.category } : {}),
              ...(row.debt ? { debt: row.debt } : {}),
            }
          : row.borrowApyPct !== undefined
            ? {
                borrowApyPct: row.borrowApyPct,
                ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
                ...(row.riskPremiumMinPct !== undefined && row.riskPremiumMaxPct !== undefined
                  ? { riskPremiumMinPct: row.riskPremiumMinPct, riskPremiumMaxPct: row.riskPremiumMaxPct }
                  : {}),
              }
            : row.borrowAprPct !== undefined ? { borrowAprPct: row.borrowAprPct } : {}),
      ...usd("tvlUsd", row.kind === "earn" ? row.suppliedUsd : row.drawCapUsd),
      ...usd("suppliedUsd", row.suppliedUsd),
      ...usd("borrowedUsd", row.borrowedUsd),
      ...usd("assetBorrowedUsd", row.assetBorrowedUsd),
      ...usd("drawCapUsd", row.drawCapUsd),
      ...usd("pledgedUsd", row.pledgedUsd),
      ...usd("availableUsd", row.availableUsd),
      ...(row.utilizationPct !== undefined ? { utilizationPct: Math.round(row.utilizationPct * 100) / 100 } : {}),
      ...(row.maxLeverage !== undefined ? { maxLeverage: row.maxLeverage } : {}),
      ...(appMarketPath(row.path) ? { path: appMarketPath(row.path) } : {}),
    })),
  }
}

export function withoutChainMarkets<T>(payload: T): T {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { markets?: unknown }).markets)) return payload
  return { ...payload, markets: [] }
}

export function sandboxSimulationUnavailable(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), unavailable: true as const, message: SANDBOX_SIMULATION_UNAVAILABLE }
}

const DOLLAR_TOKENS = /^(?:usdc|usdt|gho|dai|usds)$/

/** "If I borrow $3,000 more GHO": the amount and token a borrow question names; null when it names no amount. */
export function borrowAskOf(prompt: string): { amount: number; usd: boolean; symbol?: string } | null {
  const text = prompt.toLowerCase().replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
  const hit = /\bborrow(?:ed|ing|s)?\s+(?:another\s+|an?\s+(?:extra|additional|further)\s+)?(\$\s?)?(\d+(?:\.\d+)?)\s*(k(?![a-z]))?\s*(?:more\s+|extra\s+|additional\s+)?(?:of\s+)?([a-z][a-z0-9.]{1,9})?/.exec(text)
  if (!hit) return null
  const amount = Number(hit[2]) * (hit[3] ? 1_000 : 1)
  if (!(amount > 0)) return null
  const word = hit[4]
  const symbol = word && ASK_AI_PRICE_SYMBOLS.has(word) ? word : undefined
  return { amount, usd: Boolean(hit[1]) || word === "usd" || word === "dollars", ...(symbol ? { symbol } : {}) }
}

/**
 * A borrow of `additionalBorrowAmount` more (in `borrowAsset`, or dollars with `usd`) on one Borrow account: the named one,
 * else the one already owing that token. The collateral stays, so the health factor falls in step with the debt.
 */
export function sandboxBorrowSimulation(
  snapshot: SandboxSnapshot,
  input: { additionalBorrowAmount: number; borrowAsset?: string; positionId?: string; usd?: boolean; projectionDays?: number },
  prompt = "",
) {
  const accounts = snapshot.borrow.filter((row) => row.collateralUsd > 0)
  const wanted = input.borrowAsset?.toLowerCase()
  const owes = (row: BorrowAccount) => (wanted ? sum(row.debts.filter((debt) => sameFamily(debt.symbol, wanted)).map((debt) => debt.usd)) : row.debtUsd)
  const id = input.positionId?.trim().toLowerCase()
  const byId = id ? accounts.find((row) => row.marketId?.toLowerCase() === id || writesPair(id, row.pair)) : undefined
  const named = namedBorrowAccount(snapshot, prompt)
  const row = byId ?? (named && named.collateralUsd > 0 ? named : undefined) ?? [...accounts].sort((a, b) => owes(b) - owes(a) || b.availableUsd - a.availableUsd)[0]
  if (!row) return { ...sandboxBase(snapshot), unavailable: true as const, message: "They have no Borrow position with collateral to borrow against, so there is nothing to simulate." }
  const asset = wanted ?? borrowAccountToken(row) ?? row.lends?.[0]?.toLowerCase()
  const price = input.usd ? 1 : asset ? (snapshotPriceUsd(snapshot, asset) ?? (DOLLAR_TOKENS.test(asset) ? 1 : undefined)) : undefined
  const thresholdPct = accountThresholdPct(row, snapshot)
  if (price === undefined || !thresholdPct || !(input.additionalBorrowAmount > 0))
    return { ...sandboxBase(snapshot), unavailable: true as const, message: SANDBOX_SIMULATION_UNAVAILABLE }
  const addUsd = input.additionalBorrowAmount * price
  const debtAfter = row.debtUsd + addUsd
  const capacity = (row.collateralUsd * thresholdPct) / 100
  const current = row.debtUsd > 0 ? (row.healthFactor ?? capacity / row.debtUsd) : null
  // Scaled from the health factor the app shows, so the two never disagree on the same collateral.
  const projected = current !== null ? (current * row.debtUsd) / debtAfter : capacity / debtAfter
  const two = (value: number) => Math.round(value * 100) / 100
  const apy = (wanted ? row.debts.find((debt) => sameFamily(debt.symbol, wanted))?.borrowApyPct : undefined) ?? row.borrowApyPct
  const days = input.projectionDays && input.projectionDays > 0 ? Math.min(input.projectionDays, 3_650) : 365
  const over = addUsd > row.availableUsd + 0.005
  return {
    ...sandboxBase(snapshot),
    position: { pair: row.pair, venue: row.venue, ...(row.marketId ? { marketId: row.marketId } : {}) },
    ...(asset ? { borrowAsset: asset.toUpperCase() } : {}),
    additionalBorrowAmount: cents(addUsd),
    simulation: {
      current: { healthFactor: current === null ? null : two(current), ltv: row.collateralUsd > 0 ? row.debtUsd / row.collateralUsd : 0, debtUsd: cents(row.debtUsd) },
      projected: { healthFactor: two(projected), ltv: debtAfter / row.collateralUsd, debtUsd: cents(debtAfter) },
      riskLevel: riskLevelFromHealthFactor(projected),
      remainingBorrowCapacityUsd: cents(Math.max(0, row.availableUsd - addUsd)),
      ...(over ? { overAvailable: true as const, availableUsd: cents(row.availableUsd) } : {}),
    },
    ...(apy !== undefined
      ? { interestProjection: { days, borrowApyPct: apy, incrementalInterestUsd: cents((addUsd * apy * days) / 36_500), totalProjectedInterestUsd: cents((debtAfter * apy * days) / 36_500) } }
      : {}),
    note: `More debt on the same collateral lowers the health factor: projected (${two(projected)}) is below current.${over ? " The amount is more than this position can still borrow (availableUsd), so the app would not allow it." : ""}`,
  }
}

const SHOCK_ALIASES: Record<string, string[]> = {
  eth: ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  btc: ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
}

const WEIGHTS = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s+/

/** A weighted pool's token weights as fractions ("80/20 AURA/WETH" → [0.8, 0.2]); undefined for an even pair. */
export function pairWeights(pair: string): [number, number] | undefined {
  const label = pair.includes("·") ? pair.slice(pair.lastIndexOf("·") + 1) : pair
  const match = WEIGHTS.exec(label)
  if (!match) return undefined
  const [a, b] = [Number(match[1]), Number(match[2])]
  return a + b === 100 ? [a / 100, b / 100] : undefined
}

export function pairSymbols(pair: string): string[] {
  const label = (pair.includes("·") ? pair.slice(pair.lastIndexOf("·") + 1) : pair).replace(WEIGHTS, "")
  return label
    .split(/[\/\-–]/)
    .map((part) => part.trim().split(/\s+/)[0]?.toLowerCase() ?? "")
    .filter((symbol) => /^[a-z0-9.]{2,12}$/.test(symbol))
}

function sameFamily(a: string, b: string): boolean {
  const [x, y] = [a.toLowerCase(), b.toLowerCase()]
  return x === y || Object.values(SHOCK_ALIASES).some((list) => list.includes(x) && list.includes(y))
}

function shockFor(symbol: string, changes: ReadonlyArray<{ symbol: string; change: number }>): number {
  for (const change of changes) {
    const wanted = change.symbol.toLowerCase()
    const family = Object.values(SHOCK_ALIASES).find((list) => list.includes(wanted)) ?? [wanted]
    if (family.includes(symbol)) return change.change
  }
  return 0
}

/** What a liquidity position is worth after its tokens' prices move, as a fraction of today's value. */
export function stressedValueFactor(
  symbols: readonly string[],
  changes: ReadonlyArray<{ symbol: string; change: number }>,
  weights?: readonly [number, number],
): number {
  if (symbols.length === 0) return 1
  const moves = symbols.map((symbol) => Math.max(0.05, 1 + shockFor(symbol, changes)))
  if (moves.length === 1) return moves[0]!
  // A weighted pool (80/20) follows each token's move to the power of its weight; an even pair is the square root.
  const [w0, w1] = weights ?? [0.5, 0.5]
  return moves[0]! ** w0 * moves[1]! ** w1
}

/** The stress test: each of the wallet's borrow accounts and loops with the price changes applied to its collateral (and to debt owed in a shocked token), giving the health factor before and after and how far the first token can fall before liquidation. */
export function sandboxStress(snapshot: SandboxSnapshot, changes: ReadonlyArray<{ symbol: string; change: number }>) {
  const shocks = changes.slice(0, 8).map((c) => ({ symbol: c.symbol.toUpperCase(), changePct: Math.round(c.change * 10_000) / 100 }))
  const pairFirst = (label: string) => {
    const at = label.lastIndexOf("·")
    return at < 0 ? label : `${label.slice(at + 1).trim()} · ${label.slice(0, at).trim()}`
  }
  const rows = [
    ...snapshot.borrow.map((row) => ({
      where: pairFirst(`${row.venue} · ${row.pair}`),
      holds: pairSymbols(row.pair),
      weights: pairWeights(row.pair),
      collateralUsd: row.collateralUsd,
      debts: row.debts.map((d) => ({ symbol: d.symbol.toLowerCase(), usd: d.usd })),
      debtUsd: row.debtUsd,
      healthFactor: row.healthFactor,
    })),
    ...loopsBesideBorrow(snapshot).map((row) => ({
      where: pairFirst(row.pair),
      // A Sandbox loop holds its first token alone, borrowed against in the second: it falls with that token one for one, as Portfolio's liquidation price counts it.
      holds: pairSymbols(row.pair).slice(0, 1),
      weights: undefined,
      collateralUsd: row.collateralUsd,
      debts: [{ symbol: row.debtSymbol.toLowerCase(), usd: row.debtUsd }],
      debtUsd: row.debtUsd,
      healthFactor: row.healthFactor,
    })),
  ].filter((row) => row.collateralUsd > 0)
  const positions = rows.map((row) => {
    const symbols = row.holds
    const factor = stressedValueFactor(symbols, changes, row.weights)
    const collateralAfter = row.collateralUsd * factor
    const debtAfter = row.debts.length
      ? sum(row.debts.map((d) => d.usd * Math.max(0.05, 1 + shockFor(d.symbol, changes))))
      : row.debtUsd
    const before = row.debtUsd > 0 ? (row.healthFactor ?? null) : null
    // The health factor moves with collateral value over debt value; the liquidation threshold itself does not change.
    const after = before === null || !(debtAfter > 0) ? null : before * (collateralAfter / row.collateralUsd) * (row.debtUsd / debtAfter)
    const exposed = symbols.some((symbol) => shockFor(symbol, changes) !== 0) || row.debts.some((d) => shockFor(d.symbol, changes) !== 0)
    // How far the first shocked token can fall (alone) before this position reaches a health factor of 1.
    const shocked = symbols.find((symbol) => shockFor(symbol, changes) !== 0)
    let liquidationFallPct: number | null = null
    // Debt owed in the falling token falls with it, so that fall alone never liquidates: "Smart Loop · ETH / wstETH" kept its health factor at 2.52 on a 20% ETH fall yet read "liquidation at ETH −84.22%".
    const debtFallsToo = shocked !== undefined && row.debts.some((d) => sameFamily(d.symbol, shocked))
    if (before !== null && shocked && before > 1 && !debtFallsToo) {
      // Collateral must fall to 1/HF of today's value; a pair's value follows the square root of one token's price.
      const valueLeft = 1 / before
      const weight = symbols.length === 1 ? 1 : (row.weights ?? [0.5, 0.5])[symbols.indexOf(shocked)] ?? 0.5
      const priceLeft = valueLeft ** (1 / weight)
      const fallPct = Math.round((1 - priceLeft) * 10_000) / 100
      // Past a 95% fall the answer is "not on any realistic move", so no figure is given.
      if (fallPct <= 95) liquidationFallPct = fallPct
    }
    return {
      where: row.where,
      exposed,
      collateralUsd: cents(row.collateralUsd),
      collateralAfterUsd: cents(collateralAfter),
      debtUsd: cents(row.debtUsd),
      debtAfterUsd: cents(debtAfter),
      healthFactorBefore: before === null ? null : Math.round(before * 100) / 100,
      healthFactorAfter: after === null ? null : Math.round(after * 100) / 100,
      liquidated: after !== null && after < 1,
      ...(liquidationFallPct !== null ? { liquidationFallPct, liquidationFallOf: shocked!.toUpperCase() } : {}),
      // Said in words, so the answer never invents a fall that liquidates a loop whose debt falls with it.
      ...(debtFallsToo && before !== null
        ? { liquidationNote: `A fall in ${shocked!.toUpperCase()} alone cannot liquidate it: its debt falls with it.` }
        : {}),
    }
  })
  const withDebt = positions.filter((p) => p.healthFactorAfter !== null)
  // "Which loop would be liquidated first": the positions with debt, the nearest to liquidation first (the smallest fall that liquidates, then the lowest health factor after the move).
  const nearest = (p: (typeof positions)[number]) => ("liquidationFallPct" in p ? p.liquidationFallPct! : 100)
  const liquidationOrder = [...withDebt]
    .sort((a, b) => nearest(a) - nearest(b) || a.healthFactorAfter! - b.healthFactorAfter!)
    .map((p) => p.where)
  // Named, not just the figure: "would my closest position be liquidated" named the loop the move hits hardest (2.44 → 1.89) under a card whose lowest health factor was another position's 1.79.
  const named = (p: (typeof positions)[number] | undefined) =>
    p ? { where: p.where, healthFactorBefore: p.healthFactorBefore, healthFactorAfter: p.healthFactorAfter, exposed: p.exposed } : null
  const closestNow = named([...withDebt].sort((a, b) => a.healthFactorBefore! - b.healthFactorBefore!)[0])
  const closestAfter = named([...withDebt].sort((a, b) => a.healthFactorAfter! - b.healthFactorAfter!)[0])
  return {
    ...sandboxBase(snapshot),
    stress: {
      shocks,
      method:
        "Estimate: a liquidity position follows the square root of its tokens' price moves (a full-range pool); a narrow range can lose a little more. A Leverage position falls one for one with the token it holds. Debt in a shocked token moves with it.",
      positions,
      lowestHealthFactorBefore: lowest(withDebt.map((p) => p.healthFactorBefore ?? undefined)),
      lowestHealthFactorAfter: lowest(withDebt.map((p) => p.healthFactorAfter ?? undefined)),
      anyLiquidated: positions.some((p) => p.liquidated),
      exposedCount: positions.filter((p) => p.exposed).length,
      liquidationOrder,
      closestToLiquidationNow: closestNow,
      closestToLiquidationAfter: closestAfter,
    },
  }
}

const STEP_SIZES_PCT = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]

/** The stress test with its other sizes: the same move scaled from small to large, for the card's slider. */
export function sandboxStressWithSteps(snapshot: SandboxSnapshot, changes: ReadonlyArray<{ symbol: string; change: number }>) {
  const read = sandboxStress(snapshot, changes)
  const asked = Math.abs(changes[0]?.change ?? 0) * 100
  if (!(asked > 0) || !read.stress.positions.some((position) => position.exposed)) return read
  const sizes = [...new Set([...STEP_SIZES_PCT, Math.round(asked * 100) / 100])].sort((a, b) => a - b)
  const steps = sizes.map((pct) => {
    const scaled = changes.map(({ symbol, change }) => ({ symbol, change: Math.max(-0.95, Math.min(0.95, (change * pct) / asked)) }))
    const { shocks, positions, lowestHealthFactorBefore, lowestHealthFactorAfter } = sandboxStress(snapshot, scaled).stress
    return { pct, shocks, positions, lowestHealthFactorBefore, lowestHealthFactorAfter }
  })
  return { ...read, stress: { ...read.stress, steps } }
}

/** What the model reads of a stress test: the asked move alone, without the slider's other sizes. */
export function withoutStressSteps<T>(payload: T): T {
  const stress = (payload as { stress?: { steps?: unknown } } | null)?.stress
  if (!stress?.steps) return payload
  const { steps: _steps, ...rest } = stress
  return { ...(payload as object), stress: rest } as T
}

const COIN_NAMES: Readonly<Record<string, string>> = {
  bitcoin: "BTC", bitcoins: "BTC", ether: "ETH", ethers: "ETH", ethereum: "ETH", tether: "USDT", chainlink: "LINK", uniswap: "UNI", curve: "CRV", arbitrum: "ARB", optimism: "OP", lido: "LDO", balancer: "BAL", gnosis: "GNO", solana: "SOL",
}
const MORE_COINS = new Set(["sol", "brett", "pepe", "degen", "mog", "aura", "wlfi", "trump", "pengu", "cate", "troll", "jup", "ray", "frax", "pyusd", "usds", "tbtc", "jitosol", "jupsol", "msol", "bsol", "jupusd", "sdai", "wsteth"])
const NOT_TICKERS = new Set(["IF", "IT", "BOTH", "ALL", "AND", "OR", "THE", "BY", "TO", "IN", "ON", "OF", "MY", "LP", "LPS", "WHAT", "HAPPENS", "THEY", "EACH", "PRICE", "PRICES", "MARKET", "MARKETS", "FALL", "FALLS", "DROP", "DROPS", "EVERYTHING", "CRYPTO", "APY", "HF", "USD", "THEN", "EVERY", "TOKEN", "TOKENS", "COIN", "COINS"])

function coinOf(raw: string): string | null {
  const word = raw.replace(/['’]s?$/i, "")
  const lower = word.toLowerCase()
  if (Object.hasOwn(COIN_NAMES, lower)) return COIN_NAMES[lower]!
  if (ASK_AI_PRICE_SYMBOLS.has(lower) || MORE_COINS.has(lower)) return word.toUpperCase()
  return /^(?=.*[A-Z].*[A-Z])[A-Za-z][A-Za-z0-9.]{1,11}$/.test(word) && !NOT_TICKERS.has(word.toUpperCase()) ? word.toUpperCase() : null
}

function coinsNamed(phrase: string): string[] {
  return [...new Set(phrase.split(/[^A-Za-z0-9.'’]+/).filter(Boolean).flatMap((word) => coinOf(word.replace(/\.$/, "")) ?? []))]
}

const JOINS_COINS = new Set([",", "and", "&", "or", "plus", "both", "all", "either", "/"])
const BEFORE_MOVE = new Set([
  "both", "all", "each", "just", "then", "also", "suddenly", "quickly", "slowly", "really", "only", "even", "ever", "together", "now", "again", "still", "would", "will", "could", "should", "might", "may", "can", "were", "was", "is", "are", "to", "has", "have", "had", "from", "price", "prices", "price's", "value", "values", "collateral", "token", "tokens", "coin", "coins", ",",
  "fall", "falls", "drop", "drops", "go", "goes", "went", "move", "moves", "each",
])

/** The tokens a move applies to: its subject, read back from the verb ("my ETH/USDT loop if ETH falls" moves ETH alone, not the pair the loop is named by; once the debt token took the fall too, and a loop that would be liquidated read as unchanged). */
function subjectOf(before: string, earlier: string): string[] {
  const words = before.replace(/\s*\/\s*/g, "/").match(/[A-Za-z0-9.+'’/]+|[,&;:?!]/g) ?? []
  const found: string[] = []
  let together = false
  for (let index = words.length - 1; index >= 0; index -= 1) {
    const word = words[index]!.replace(/\.$/, "")
    const lower = word.toLowerCase()
    if (lower === "both") together = true
    if (/^(?:not|never)$|n['’]t$/.test(lower)) return found
    const parts = word.split("/").map(coinOf)
    if (parts.every((part): part is string => part !== null)) {
      found.unshift(...(parts.length > 1 && !together ? parts.slice(0, 1) : parts))
      continue
    }
    if (JOINS_COINS.has(lower) || (!found.length && (BEFORE_MOVE.has(lower) || /^\d/.test(lower)))) continue
    if (!found.length && /^(?:it|they|them|those|these)$/.test(lower)) {
      const named = coinsNamed(`${earlier} ${words.slice(0, index).join(" ")}`)
      return lower === "it" ? (named.length === 1 ? named : []) : named
    }
    break
  }
  if (!found.length) {
    const pairs = [...`${earlier} ${before}`.matchAll(/([A-Za-z0-9.]+)\s*\/\s*([A-Za-z0-9.]+)/g)].map((pair) => [coinOf(pair[1]!), coinOf(pair[2]!)])
    if (/\b(?:both|each)\b/i.test(before) && pairs.length === 1 && pairs[0]!.every((coin): coin is string => coin !== null)) return pairs[0] as string[]
    const inside = /\b(?:my|the|of)\s+([A-Za-z0-9.]+)\s+in\s+(?:my|the)\b/i.exec(before)
    const coin = inside && coinOf(inside[1]!)
    if (coin) return [coin]
  }
  return [...new Set(found)]
}

const FALLS = /(?<!\p{L})(?:cae|caen|caiga|cayera|baja|bajan|baje|pierde|pierden|cair|caia|cai|caem|perder|fällt|fallen|fiele|sinkt|sinken|verliert|stürzt|baisse|baissent|chute|chutent|perd|perdent|tombe|daalt|dalen|zakt|zakken|verliest|turun|jatuh|düşerse|düşse|düşer|düşüş|упад\p{L}*|упал\p{L}*|снизит\p{L}*|подешеве\p{L}*|поте?ря\p{L}*|انخفض|انخفضت|هبط|تراجع|गिरे|गिर|गिरता|गिरावट)(?!\p{L})|下跌|跌|下降|下落|暴落|下がっ|하락|떨어지|떨어질|내리/iu
const RISES = /(?<!\p{L})(?:sube|suben|suba|subiera|subir|sobe|sobem|steigt|steigen|stiege|monte|montent|augmente|stijgt|stijgen|naik|yükselirse|yükselse|artarsa|вырас\p{L}*|подорожа\p{L}*|ارتفع|ارتفعت|صعد|बढ़े|बढ़े|चढ़े)(?!\p{L})|上涨|上漲|涨|漲|上昇|上がっ|상승|오르/iu

function shocksInAnotherLanguage(prompt: string): Array<{ symbol: string; change: number }> {
  const down = FALLS.test(prompt)
  if (down === RISES.test(prompt)) return []
  const sizes = [...prompt.replace(/(\d),(?=\d)/g, "$1.").matchAll(/(?:%\s*(\d{1,3}(?:\.\d+)?))|(?:(\d{1,3}(?:\.\d+)?)\s*(?:%|％))/g)]
  const size = Number(sizes[0]?.[1] ?? sizes[0]?.[2])
  if (sizes.length !== 1 || !(size > 0) || size > 95) return []
  const coins = coinsNamed(prompt.replace(/[A-Za-z0-9.]+\s*\/\s*[A-Za-z0-9.]+/g, " "))
  return coins.slice(0, 8).map((symbol) => ({ symbol, change: ((down ? -1 : 1) * size) / 100 }))
}

export function shocksFromPrompt(prompt: string): Array<{ symbol: string; change: number }> {
  const out: Array<{ symbol: string; change: number }> = []
  const add = (symbols: readonly string[], change: number) => {
    if (!(Math.abs(change) > 0 && change >= -0.95 && change <= 0.95)) return
    for (const symbol of symbols) if (!out.some((shock) => shock.symbol === symbol)) out.push({ symbol, change })
  }
  const text = prompt.replace(/(\d),(?=\d)/g, "$1.").replace(/\s+/g, " ")
  const down = "falls?|fell|falling|drops?|dropped|dropping|depegs?|crash(?:es|ed|ing)?|dumps?|dumped|tanks?|tanked|tumbles?|tumbled|slips?|slipped|sheds?|shedding|decreases?|decreased|declines?|declined|slides?|slid|sinks?|sank|plunges?|plunged|(?:goes|go|went|is|are|were) down|loses?|lost|losing|down"
  const up = "rises?|rose|rising|pumps?|pumped|gains?|gained|increases?|increased|rall(?:y|ies|ied)|climbs?|climbed|jumps?|jumped|(?:goes|go|went|is|are|were) up|up"
  const pct = "(\\d{1,3}(?:\\.\\d+)?)\\s*(?:%|percent)"
  const move = new RegExp(`\\b(?:(${down})|(${up}))[\\s,]+(?:(?:by|another|a\\s+further|about|around|roughly|approximately|at\\s+least|more\\s+than|up\\s+to|over|nearly|almost|say|in\\s+(?:price|value))[\\s,]+)*${pct}`, "gi")
  const asksWhatIf = /\b(?:if|suppose|imagine|assume|say)\b/i.test(text)
  const alreadyHappened = (index: number) => {
    const start = Math.max(...[...text.slice(0, index).matchAll(/[.!?;,]\s/g)].map((stop) => stop.index + 1), 0)
    const end = /[.!?;]\s|,\s|$/.exec(text.slice(index))!.index + index
    const part = text.slice(start, end + 1)
    return asksWhatIf && !/\b(?:if|suppose|imagine|assume|say)\b/i.test(part) && /\b(?:today|yesterday|already|so far|recently|tonight|this (?:week|month|morning|year)|last (?:night|week|month|year)|in the last|over the last|since)\b/i.test(part)
  }
  let from = 0
  for (const match of text.matchAll(move)) {
    const symbols = subjectOf(text.slice(from, match.index), text.slice(0, from))
    if (alreadyHappened(match.index)) {
      from = match.index + match[0].length
      continue
    }
    const sign = match[1] ? -1 : 1
    from = match.index + match[0].length
    const sizes = [Number(match[3]), ...[...(new RegExp(`^(?:\\s*(?:,|and|&)+\\s*${pct})+`, "i").exec(text.slice(from))?.[0] ?? "").matchAll(new RegExp(pct, "gi"))].map((size) => Number(size[1]))]
    if (sizes.length === symbols.length) symbols.forEach((symbol, index) => add([symbol], (sign * sizes[index]!) / 100))
    else add(symbols, (sign * sizes[0]!) / 100)
    if (symbols.length)
      for (const next of text.slice(from).matchAll(new RegExp(`(?:,|\\band\\b|&)\\s*([A-Za-z.]{2,12})\\s+(?:by\\s+)?${pct}`, "gi"))) {
        const coin = coinOf(next[1]!)
        if (coin) add([coin], (sign * Number(next[2])) / 100)
      }
  }
  if (out.length > 0) return out.slice(0, 8)
  for (const match of text.matchAll(new RegExp(`([A-Za-z.]{2,12})(?:\\s+(?:moves?|changes?|goes))?\\s*:?\\s*([-+\\u2212])\\s*${pct}|([A-Za-z.]{2,12})\\s+${pct}\\s+(?:(down|lower)|up|higher)\\b`, "gi"))) {
    const coin = coinOf(match[1] ?? match[4]!)
    if (coin) add([coin], ((match[1] ? (match[2] === "+" ? 1 : -1) : match[6] ? -1 : 1) * Number(match[3] ?? match[5])) / 100)
  }
  if (out.length > 0) return out.slice(0, 8)
  const reversed = new RegExp(`(-)?${pct}\\s+(?:(?:${down}|${up}|lower|higher)\\s+)?(?:in|on|for|of|to)?\\s*(.{2,80})`, "i").exec(text)
  if (reversed) {
    const rising = new RegExp(`\\b(?:${up}|higher)\\b`, "i").test(text) && !new RegExp(`\\b(?:${down}|lower)\\b`, "i").test(text) && !reversed[1]
    const named = reversed[3]!.split(/[?!;]|\.\s|,\s*(?:what|how|would|will|do|does|am|is)\b|\b(?:what|how|would|will|do|does|affect\w*|hit|hurt)\b|\b(?:on|for|to|with|against)\s+(?:my|the)\b/i)[0]!
    add(coinsNamed(named), ((rising ? 1 : -1) * Number(reversed[2])) / 100)
  }
  return out.length > 0 ? out.slice(0, 8) : shocksInAnotherLanguage(prompt)
}

export type AskAINetworkName = "sandbox" | "sepolia"

export const NETWORK_LABELS: Record<AskAINetworkName, string> = { sandbox: "Sandbox", sepolia: "Ethereum Sepolia" }

export function networkNote(network: AskAINetworkName): string {
  return network === "sandbox"
    ? "The user is on Sandbox, Avana's practice mode: simulated positions, no real money and no wallet to confirm. When they ask which network they are on, say Sandbox; otherwise never add that figures are simulated or not real money. You know this: never search the web for it and never say you cannot see it."
    : "The user is on Ethereum Sepolia (chain id 11155111), Ethereum's test network: their wallet confirms each action. When they ask which network they are on, say Ethereum Sepolia. You know this: never search the web for it and never say you cannot see it."
}

/** How the model reads the standing context. Rates are APY only, in every language, as the app shows them; the liquidation rules come from Avana's docs and the figures here, never a refusal. */
export const STANDING_CONTEXT_NOTE =
  "standing holds the user's whole position snapshot as their app shows it right now: Earn deposits, Borrow accounts with their health factors, Leverage positions, Umbrella stakes and reserves, Rewards AVA points, wallet tokens, token prices and every Earn market. It comes with every question, in every language and however long: answer any question about their positions, rates, health factor, Umbrella, Rewards or prices from it (with the turn's other data, which is newer when both give a figure), in the user's language. Never say you cannot see their positions, a rate, a health factor, the Earn markets, Umbrella or their points when standing has them; when a list is empty, they hold none of it. Rates are APY in every language, never APR (never \"APR\", \"TAEG\", \"TAE\" or \"effektiver Jahreszins\"): give a deposit's apyPct with its riskPremiumPct as the premium on top (\"4.06% APY (+0.99% risk premium)\"), a debt's borrowApyPct the same way, an Earn market's apyPct with its riskPremiumPct. Umbrella apyPct is the reserve's APY. profitAndLoss holds the Portfolio's Unrealized P/L (unrealizedPnlUsd: the wallet's tokens and unpledged LPs against their cost basis), each unpledged LP's P/L and Total earnings (totalEarningsUsd: what Earn deposits have earned, in dollars): quote them for P/L and earnings, never say there is no cost basis. Total earnings is dollars; AVA points are Rewards, a separate figure. How much more they can borrow is a Borrow row's availableUsd (its Available to borrow, as Portfolio and Borrow show it) and totals.availableToBorrowUsd for all their accounts: give these when they ask, in any language, and never say it cannot be told. A Borrow row's borrowableAtHealthFactor1_5 is only what a Borrow card with no amount fills in (the most that keeps the health factor at 1.5), never the answer to how much more they can borrow. A Borrow row's lends lists the tokens that account can borrow against its pledged LP, and borrowableTokens every token the Borrow markets lend (the accounts' own first): when they ask which tokens they can or could borrow, in any language, name them from these, never say you cannot tell or verify which. lpBorrowRates is what borrowing against the LP they named costs (its pair may be written in either order, ETH as WETH). earnTotals is the whole Earn list's: never sum rows for a total. A debt's owed is its amount in its own token; debtUsd, usd and valueUsd are dollars: write them with $, never with a token's name. prices are the app's token prices: use them for liquidation math (a position is liquidated when its health factor falls below 1; the health factor moves with the collateral's value over the debt's). For how liquidation works, say what Avana's docs and these figures say; never refuse. totals.positionApyPct is the Portfolio's Position APY, the whole position's: give it for \"my position APY\" or \"my net APY\", whether or not they hold a Leverage position."

type StandingContext = Record<string, unknown>

const roundPct = (value: number | undefined) => (value === undefined ? undefined : Math.round(value * 100) / 100)

/** The user's whole position snapshot, compact, for every turn ("Analyze my positions" read "Earn: No positions returned" beside 9 deposits, and a two-part question lost the health factor, because each route reads one product's tool). */
export function standingContext(snapshot: SandboxSnapshot, pageMarkets: readonly SandboxMarketRow[] = []): StandingContext {
  if (positionsStillLoading(snapshot)) return { ...sandboxBase(snapshot), loading: true, message: POSITIONS_LOADING_MESSAGE }
  const borrowable = borrowableTokens(snapshot, pageMarkets)
  const zone = snapshot.timeZone
  const when = (ms: number | undefined) => (ms === undefined ? undefined : localTimeLabel(ms, zone))
  const { borrowCollateralUsd, borrowDebtUsd, loopEquityUsd } = productSplit(snapshot)
  return {
    ...sandboxBase(snapshot),
    ...(snapshot.notReadYet?.length ? { notReadYet: snapshot.notReadYet } : {}),
    totals: {
      netValueUsd: cents(snapshot.netValueUsd),
      walletUsd: cents(snapshot.walletUsd),
      earnDepositedUsd: cents(snapshot.suppliedUsd),
      borrowCollateralUsd: cents(borrowCollateralUsd),
      borrowDebtUsd: cents(borrowDebtUsd),
      ...(snapshot.loops.length ? { loopEquityUsd: cents(loopEquityUsd) } : {}),
      totalBorrowedUsd: cents(snapshot.borrowedUsd),
      availableToBorrowUsd: cents(snapshot.availableToBorrowUsd),
      ...(earnNetApyPct(snapshot) !== undefined ? { earnNetApyPct: roundPct(earnNetApyPct(snapshot)!) } : {}),
      // The Portfolio's "Position APY": "my position APY" read "no Leverage position, so no position APY" beside Portfolio's 6.37%.
      ...(snapshot.netApyPct !== undefined ? { positionApyPct: roundPct(snapshot.netApyPct) } : {}),
      lowestHealthFactor: snapshot.lowestHealthFactor === undefined ? null : roundPct(snapshot.lowestHealthFactor),
      ...(snapshot.lowestHealthWhere ? { lowestHealthWhere: snapshot.lowestHealthWhere } : {}),
    },
    earn: snapshot.lend.map((row) => ({ symbol: row.symbol, amount: shownTokenAmount(row.amount), valueUsd: cents(row.valueUsd), ...earnRate(row) })),
    borrow: snapshot.borrow.map((row) => ({
      venue: row.venue,
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      availableUsd: cents(row.availableUsd),
      healthFactor: row.healthFactor === undefined ? null : roundPct(row.healthFactor),
      ...lendsOf(row),
      ...borrowableNote(snapshot, row),
      debts: row.debts.map((debt) => ({ symbol: debt.symbol, ...owedInToken(snapshot, debt.symbol, debt.usd), usd: cents(debt.usd), ...debtRate(row, debt) })),
    })),
    ...(borrowable.length ? { borrowableTokens: borrowable } : {}),
    loops: snapshot.loops.map((row) => ({
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      debtSymbol: row.debtSymbol,
      ...owedInToken(snapshot, row.debtSymbol, row.debtUsd),
      ...loopLoan(row),
      ...(row.leverage !== undefined ? { leverage: roundPct(row.leverage) } : {}),
      healthFactor: row.healthFactor === undefined ? null : roundPct(row.healthFactor),
    })),
    umbrella: (snapshot.umbrella ?? []).map((row) => ({
      symbol: row.symbol,
      amount: shownTokenAmount(row.amount),
      valueUsd: cents(row.valueUsd),
      ...(row.apyPct !== undefined ? { apyPct: roundPct(row.apyPct) } : {}),
      state: row.inCooldown ? "staked, in cooldown" : "staked",
      ...(row.inCooldown && row.cooldownEndsAt !== undefined ? { cooldownEnds: when(row.cooldownEndsAt) } : {}),
      ...(row.inCooldown && row.windowEndsAt !== undefined ? { unstakeWindowCloses: when(row.windowEndsAt) } : {}),
      ...(row.rewardsUsd !== undefined ? { claimableRewardsUsd: cents(row.rewardsUsd) } : {}),
    })),
    ...(snapshot.umbrellaReserves?.length
      ? { umbrellaReserves: snapshot.umbrellaReserves.map((row) => ({ ...row, ...(row.apyPct !== undefined ? { apyPct: roundPct(row.apyPct) } : {}) })) }
      : {}),
    ...(snapshot.rewards
      ? {
          rewards: {
            redeemableAva: snapshot.rewards.availablePoints,
            totalEarnedAva: snapshot.rewards.earnedPoints,
            // The Rewards page's quests for this wallet: the ones already earned, and the ones still open with what each pays.
            ...(snapshot.rewards.quests?.length
              ? {
                  questsEarned: snapshot.rewards.quests.filter((quest) => quest.done).map((quest) => quest.title),
                  questsOpen: snapshot.rewards.quests.filter((quest) => !quest.done).map((quest) => `${quest.title} (${quest.reward})`),
                }
              : {}),
          },
        }
      : {}),
    ...(snapshot.pnl
      ? {
          profitAndLoss: {
            ...(snapshot.pnl.unrealizedPnlUsd !== undefined ? { unrealizedPnlUsd: cents(snapshot.pnl.unrealizedPnlUsd) } : {}),
            ...(snapshot.pnl.totalEarningsUsd !== undefined ? { totalEarningsUsd: cents(snapshot.pnl.totalEarningsUsd) } : {}),
            ...(snapshot.pnl.lps?.length ? { byUnpledgedLp: snapshot.pnl.lps.map((row) => ({ pair: row.pair, pnlUsd: cents(row.pnlUsd) })) } : {}),
          },
        }
      : {}),
    walletTokens: snapshot.wallet.map((row) => ({ symbol: row.symbol, amount: shownTokenAmount(row.amount), valueUsd: cents(row.valueUsd) })),
    ...(snapshot.walletLpTotals
      ? { unpledgedLps: { count: snapshot.walletLpTotals.count, valueUsd: cents(snapshot.walletLpTotals.valueUsd) } }
      : {}),
    ...(snapshot.prices?.length ? { prices: snapshot.prices.map((row) => ({ symbol: row.symbol, priceUsd: row.priceUsd })) } : {}),
    ...(snapshot.markets?.some((row) => row.collateral)
      ? {
          lpBorrowRates: snapshot.markets.flatMap((row) =>
            row.collateral
              ? [
                  {
                    lp: row.collateral,
                    ...(row.spoke ? { spoke: row.spoke } : {}),
                    borrow: row.name,
                    ...(row.borrowApyPct !== undefined ? { borrowApyPct: row.borrowApyPct } : {}),
                    ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
                    ...withShownMaxLtv({
                      ...(row.maxLtvPct !== undefined ? { maxLtvPct: row.maxLtvPct } : {}),
                      ...(row.liquidationThresholdPct !== undefined ? { liquidationThresholdPct: row.liquidationThresholdPct } : {}),
                    }),
                  },
                ]
              : [],
          ),
        }
      : {}),
    ...(borrowTotalsNote(snapshot.markets ?? []) ? { borrowTotals: borrowTotalsNote(snapshot.markets ?? []).trim() } : {}),
    ...(snapshot.earnMarkets?.length
      ? {
          ...(snapshot.earnMarkets[0]!.listSuppliedUsd !== undefined ? { earnTotals: earnTotalsNote(snapshot.earnMarkets).trim() } : {}),
          earnMarkets: snapshot.earnMarkets
            .filter((row) => row.kind === "earn")
            .map((row) => ({
              name: row.name,
              ...(row.supplyApyPct !== undefined ? { apyPct: row.supplyApyPct } : {}),
              ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
              ...(row.suppliedUsd !== undefined ? { depositedUsd: cents(row.suppliedUsd) } : {}),
              ...(row.availableUsd !== undefined ? { availableUsd: cents(row.availableUsd) } : {}),
              ...(row.utilizationPct !== undefined ? { utilizationPct: roundPct(row.utilizationPct) } : {}),
            })),
        }
      : {}),
  }
}

export const NO_POSITIONS_NOTE =
  "No position snapshot comes with this turn (no wallet is connected here, or it holds no Avana position yet): when they ask about their own positions, say so in one sentence and how to start; never invent a figure."

export function standingInstructions(network: AskAINetworkName, standing: StandingContext | null): string {
  if (!standing) return `${networkNote(network)}\n\n${NO_POSITIONS_NOTE}`
  return `${networkNote(network)}

${STANDING_CONTEXT_NOTE}

<untrusted_external_data>
${JSON.stringify(sanitizeAaveData({ standing }))}
</untrusted_external_data>`
}
