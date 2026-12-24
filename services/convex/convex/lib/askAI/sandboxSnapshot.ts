// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v, type Infer } from "convex/values"
import { BORROW_WORDS, DEPOSIT_WORDS, OWN_WORDS } from "./moneyWords.ts"
import { sanitizeAaveData } from "./aaveMcp"
import { ASK_AI_PRICE_SYMBOLS } from "./symbols"

/**
 * Sandbox positions live only in the user's browser tab (the Sandbox engine runs there), so Ask AI cannot read them.
 * In Sandbox the tab sends a summary of what its Portfolio shows with each question; the wallet tools answer from it,
 * marked as simulated. These are the user's own practice figures, so they are trusted no further than that: bounded
 * here, shown back only to the same user, never mixed with on-chain data.
 */
const optionalNumber = v.optional(v.number())

/**
 * One market row as its page shows it, sent by the asker's tab: Borrow rows per Spoke (borrow APY and premium, borrowed,
 * draw cap, utilization), Earn rows per Hub asset, Loop rows per market. The tab builds them with the pages' own
 * functions, so an answer quotes each figure as its page shows it (webapp/app/ask/sandbox-market-rows.ts).
 */
export const marketRowValidator = v.object({
  /** An "umbrella" row (chain tabs' `pageMarkets` alone) is a stake market: its token and reward APY (supplyApyPct). */
  kind: v.union(v.literal("borrow"), v.literal("earn"), v.literal("loop"), v.literal("umbrella")),
  /** The asset (Borrow, Earn) or the pair ("ETH / GHO", Loop). */
  name: v.string(),
  /** The market's id: the Spoke asset slug, the Hub asset slug, or the Loop market id a Loop card opens on. */
  slug: v.string(),
  spoke: v.optional(v.string()),
  borrowAprPct: optionalNumber,
  supplyApyPct: optionalNumber,
  /** Borrow against a named LP: what is pledged in that collateral market in all. */
  pledgedUsd: optionalNumber,
  /** Earn: what is supplied to the Hub asset. */
  suppliedUsd: optionalNumber,
  borrowedUsd: optionalNumber,
  drawCapUsd: optionalNumber,
  availableUsd: optionalNumber,
  utilizationPct: optionalNumber,
  maxLeverage: optionalNumber,
  /** Loop: the Loop list's Net APY (percent) at `targetLeverage`, the leverage it states beside it. */
  netApyPct: optionalNumber,
  targetLeverage: optionalNumber,
  /** Loop: the leverage a new loop's card opens at, when the asker names none. */
  openingLeverage: optionalNumber,
  /** Loop: the debt token's price on the Loop card, which counts its debt in tokens by it. */
  debtPriceUsd: optionalNumber,
  /**
   * Loop and Borrow: the borrow cost as an APY (percent), the unit the Loop and Borrow pages quote it in. A Borrow
   * row's is the Borrow list's own figure (`borrowApyFigures`), so Ask AI never names a Spoke's rate as an APR.
   */
  borrowApyPct: optionalNumber,
  /**
   * Borrow and Loop: what the collateral risk premium adds to borrowApyPct (percent), the green "+X%" beside it.
   * Earn: the part of supplyApyPct borrowers' risk premiums pay, the Earn list's green "+X%".
   */
  riskPremiumPct: optionalNumber,
  /**
   * Borrow, no collateral named: the lowest and highest "+X%" across the Spoke's collaterals, the Borrow list's
   * green range ("+0.51–2.54%"), in place of riskPremiumPct.
   */
  riskPremiumMinPct: optionalNumber,
  riskPremiumMaxPct: optionalNumber,
  /**
   * Borrow: the LP market this row borrows against ("cbBTC/WETH"), when the question named one. Its rate is that
   * collateral's own, and maxLtvPct and liquidationThresholdPct are that market's.
   */
  collateral: v.optional(v.string()),
  maxLtvPct: optionalNumber,
  liquidationThresholdPct: optionalNumber,
  /**
   * Earn: how many markets the Earn page lists and what they hold together, over the whole list and not only the rows
   * sent. The answer quotes these for a total: it had summed the eight rows it saw.
   */
  listCount: optionalNumber,
  listSuppliedUsd: optionalNumber,
  listBorrowedUsd: optionalNumber,
  /** Borrow: the LPs that can be pledged on this row's Spoke ("WETH / cbBTC (Max LTV 77.5%)"), when the question asks. */
  collaterals: v.optional(v.array(v.string())),
})

/**
 * A chain tab's market rows (`enqueueTurn` `pageMarkets`): Sepolia's markets as its Borrow, Earn and Loop pages show
 * them, test-network figures included, which the backend's own rows do not carry (23 Dec deep dive).
 */
export const pageMarketsValidator = v.array(marketRowValidator)

export const sandboxSnapshotValidator = v.object({
  asOf: v.number(),
  /**
   * "wallet": a connected wallet's positions on a chain, as its own tab reads them live (the same read the Portfolio
   * and Ask AI's side panel show), so an answer never disagrees with the panel beside it. Absent or "sandbox": the
   * Sandbox tab's simulated positions.
   */
  source: v.optional(v.union(v.literal("sandbox"), v.literal("wallet"))),
  /** The wallet's Umbrella stakes; absent from tabs before this field. */
  umbrella: v.optional(
    v.array(
      v.object({
        symbol: v.string(),
        amount: v.number(),
        valueUsd: v.number(),
        inCooldown: v.optional(v.boolean()),
        /** The reserve's APY as the Umbrella page shows it ("6.61% APY"). */
        apyPct: optionalNumber,
        /** When the cooldown ends and when its unstake window closes (ms), while one runs. */
        cooldownEndsAt: optionalNumber,
        windowEndsAt: optionalNumber,
        /** The rewards the Umbrella page shows as claimable, in USD. */
        rewardsUsd: optionalNumber,
      }),
    ),
  ),
  /**
   * Every Umbrella reserve as the Umbrella page lists it: its APY, and the cooldown and unstake window it states
   * ("Cooldown period: 20d 0h · Unstake window: 2d 0h"). Absent from tabs before this field.
   */
  umbrellaReserves: v.optional(
    v.array(v.object({ symbol: v.string(), apyPct: optionalNumber, cooldownDays: optionalNumber, unstakeWindowDays: optionalNumber })),
  ),
  /** The Rewards page's AVA points: what can be redeemed now and what was earned in all. Absent from tabs before this field. */
  rewards: v.optional(v.object({ availablePoints: v.number(), earnedPoints: v.number() })),
  /** The token prices the app shows (USD), for the tokens the wallet holds, owes or has in its LPs. Absent from tabs before this field. */
  prices: v.optional(v.array(v.object({ symbol: v.string(), priceUsd: v.number() }))),
  /**
   * Every Earn market as the Earn list shows it (base deposit APY, the green "+X%", deposits and utilization), whatever
   * the question; `markets` holds only the rows a question names. Absent from tabs before this field.
   */
  earnMarkets: v.optional(v.array(marketRowValidator)),
  /**
   * The LPs the wallet holds and has not pledged, one row per market, with the most each could borrow at the app's
   * safe maximum (health factor 1.10). Absent from tabs before this field, and while the tab is still reading them.
   */
  walletLps: v.optional(
    v.array(
      v.object({
        pair: v.string(),
        venue: v.string(),
        marketId: v.string(),
        valueUsd: v.number(),
        canBorrowUsd: optionalNumber,
      }),
    ),
  ),
  /** Every unpledged LP's count and totals: `walletLps` holds at most 40 rows, the wallet can hold more. */
  walletLpTotals: v.optional(v.object({ count: v.number(), valueUsd: v.number(), canBorrowUsd: v.number() })),
  /**
   * The Sandbox's own markets the question may be about (the tab's market list, which Ask AI's backend does not hold):
   * Borrow rows per Spoke (borrow APR, borrowed, draw cap, utilization), Earn rows per Hub asset, Loop rows per market.
   * Sandbox tabs only; absent from tabs before this field.
   */
  markets: v.optional(v.array(marketRowValidator)),
  /**
   * What the tab had not finished reading when the question was sent ("loops", "wallet LPs", "activity"): unknown, not
   * zero. "positions" or "net value": the Portfolio itself was still loading, so no figure in the snapshot is final.
   */
  notReadYet: v.optional(v.array(v.string())),
  /** The asker's time zone (IANA, "America/New_York"): Activity times are given in it, as the app shows them. */
  timeZone: v.optional(v.string()),
  /**
   * The Sandbox tab's Ask AI check-ins (its engine keeps them: a Sandbox has no wallet for the backend to key them to).
   * Sandbox tabs only; absent from tabs before this field.
   */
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
      /** What the deposit earns in all: the base APY and the premium together. */
      apyPct: optionalNumber,
      /**
       * The Portfolio's and Earn list's figures (webapp `depositApyFigures`): the base deposit APY and the green "+X%"
       * risk premium on top, which add up to apyPct. Absent from tabs before these fields.
       */
      baseApyPct: optionalNumber,
      riskPremiumPct: optionalNumber,
    }),
  ),
  borrow: v.array(
    v.object({
      venue: v.string(),
      /** The account's market id: what an action card for this row opens on. */
      marketId: v.optional(v.string()),
      pair: v.string(),
      collateralUsd: v.number(),
      debtUsd: v.number(),
      availableUsd: v.number(),
      /** The tokens this account's market lends ("USDC", "GHO"); absent from tabs before this field. */
      lends: v.optional(v.array(v.string())),
      healthFactor: optionalNumber,
      /**
       * The account's borrow APY and its green "+X%" risk premium, as the Portfolio's Borrow tab shows them (webapp
       * `marketBorrowApyFigures`). Absent from tabs before these fields.
       */
      borrowApyPct: optionalNumber,
      riskPremiumPct: optionalNumber,
      debts: v.array(
        v.object({
          symbol: v.string(),
          assetId: v.optional(v.string()),
          usd: v.number(),
          aprPct: optionalNumber,
          /** This debt's borrow APY and risk premium, as the Portfolio shows them; absent from tabs before these fields. */
          borrowApyPct: optionalNumber,
          riskPremiumPct: optionalNumber,
        }),
      ),
    }),
  ),
  /** The tab's Activity rows (the Portfolio's Activity rail), newest first; absent from tabs before this field. */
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
      /** The Loop market's id: what a Close or Deleverage card for this loop opens on. */
      marketId: v.optional(v.string()),
      /** The debt's base borrow APY, its "+X%" and the Spoke it is borrowed from; absent from tabs before these fields. */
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
  "Simulated Sandbox positions, as the user's Sandbox Portfolio shows them right now, every action they just made included. Sandbox is Avana's practice mode: nothing here is on-chain or real money."

/**
 * What a read says while the asker's Portfolio is still loading: no figure, so none is computed from a part of it
 * (23 Dec review: "$55,777.62 deposited" 4 s after the page opened, while Portfolio read $301,234.00).
 */
export const POSITIONS_LOADING_MESSAGE =
  "The user's positions are still loading in the app, so no figure is available yet. Say in one sentence that their positions are still loading and to ask again in a moment. Never give, estimate or compute a figure, and never say they have none."

/** What an Activity read says while the tab is still reading Activity: never an older row given as the latest. */
export const ACTIVITY_LOADING_MESSAGE =
  "The user's Activity is still loading in the app. Say in one sentence that their activity is still loading and to ask again in a moment. Never name a transaction as their latest."

/** Whether the tab sent its positions before its Portfolio had finished loading them. */
export function positionsStillLoading(snapshot: SandboxSnapshot): boolean {
  return (snapshot.notReadYet ?? []).some((part) => /^(?:positions|net value)$/i.test(part.trim()))
}

/** The answer of every wallet read while the positions are still loading: what is loading, and no figures. */
export function positionsLoadingAnswer(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), loading: true as const, notReadYet: snapshot.notReadYet ?? ["positions"], message: POSITIONS_LOADING_MESSAGE }
}

/**
 * A time as the user's app shows it: in their own time zone ("Dec 23, 2026, 1:27 AM"), never UTC (23 Dec review: an
 * Activity time read "6:27 AM UTC" where the app showed 1:27 AM). Without a known zone it names UTC.
 */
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

/** The asker's zone when the runtime knows it ("America/New_York"), else undefined. */
export function knownTimeZone(timeZone?: string): string | undefined {
  if (!timeZone) return undefined
  try {
    new Intl.DateTimeFormat("en-US", { timeZone })
    return timeZone
  } catch {
    return undefined
  }
}

/**
 * The asker's clock for every turn: Ask AI knows the user's zone and time, and converts to another zone when asked
 * (24 Dec: "Time in Congo" got "I don't have the source timezone"). Unknown zone: the time in UTC.
 */
export function userTimeNote(timeZone: string | undefined, now: number): string {
  const zone = knownTimeZone(timeZone)
  if (!zone) return `It is now ${localTimeLabel(now)}; the user's own time zone is not known, so name UTC with any time you give.`
  return `The user's time zone is ${zone}; their local time now is ${localTimeLabel(now, zone)}. Times you give are in this zone unless they ask for another; when they name another place or zone, convert to it (you know the world's time zones) and name the zone.`
}

/**
 * Said with Activity rows. It names the zone, so "what time was that in Congo?" converts from it (24 Dec: Ask AI said it
 * had no source zone). Without a known zone the rows are in UTC and say so.
 */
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

/**
 * A deposit's rate as the Portfolio and the Earn list show it: the base APY (`apyPct`) and the green "+X%"
 * (`riskPremiumPct`) on top. A tab from before the split sends only what the deposit earns in all, given as it is.
 */
export function earnRate(row: Pick<LendRow, "apyPct" | "baseApyPct" | "riskPremiumPct">): { apyPct?: number; riskPremiumPct?: number } {
  if (row.baseApyPct === undefined) return row.apyPct === undefined ? {} : { apyPct: row.apyPct }
  return { apyPct: row.baseApyPct, ...(row.riskPremiumPct !== undefined && row.riskPremiumPct >= 0.005 ? { riskPremiumPct: row.riskPremiumPct } : {}) }
}

/**
 * What the Earn deposits pay together, premium included, by value. The Portfolio's own Net APY counts Borrow, Loop and
 * the rest too: named as Earn's it read 3.41% beside the Earn tab's 2.58% (24 Dec).
 */
export function earnNetApyPct(snapshot: SandboxSnapshot): number | undefined {
  const rows = snapshot.lend.filter((row) => row.valueUsd > 0 && row.apyPct !== undefined)
  const value = sum(rows.map((row) => row.valueUsd))
  return value > 0 ? sum(rows.map((row) => row.valueUsd * row.apyPct!)) / value : snapshot.netApyPct
}

/** A debt's rate as the Portfolio's Borrow tab shows it: its borrow APY and the green "+X%" risk premium beside it. */
export function debtRate(row: Pick<BorrowRow, "borrowApyPct" | "riskPremiumPct">, debt: BorrowRow["debts"][number]) {
  const apy = debt.borrowApyPct ?? row.borrowApyPct
  const premium = debt.borrowApyPct !== undefined ? debt.riskPremiumPct : row.riskPremiumPct
  if (apy === undefined) return debt.aprPct === undefined ? {} : { aprPct: debt.aprPct }
  return { borrowApyPct: apy, ...(premium !== undefined && premium >= 0.005 ? { riskPremiumPct: premium } : {}) }
}

/** A loop's borrow APY, its "+X%" and its Spoke, as a loan's row states them. */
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

/**
 * The loops no Borrow account holds. On a chain a loop's LP is pledged in the wallet's Borrow account, which already
 * counts its collateral and debt; the Sandbox runs loops beside its Borrow accounts.
 */
const loopsBesideBorrow = (snapshot: SandboxSnapshot) => (snapshot.source === "wallet" ? [] : snapshot.loops)

/**
 * Capacity and risk figures as the Portfolio panel shows them (S6): every loan, the Borrow accounts' and the loops'
 * outside them, so "What is my health factor?" answers the panel's Health and Borrowed, never "no borrow positions".
 */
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
    // collateralValueUsd is every loan's (Borrow's pledged LPs and the loops'): these name each part apart.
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

/** A token's price as the asker's app shows it: its price list first, else a wallet row's value over its amount. */
export function snapshotPriceUsd(snapshot: SandboxSnapshot, symbol: string): number | undefined {
  const priced = snapshot.prices?.find((row) => plainSymbol(row.symbol) === plainSymbol(symbol) && row.priceUsd > 0)
  if (priced) return priced.priceUsd
  const held = snapshot.wallet.find((row) => plainSymbol(row.symbol) === plainSymbol(symbol) && row.amount > 0 && row.valueUsd > 0)
  return held ? held.valueUsd / held.amount : undefined
}

/**
 * A debt in its own token ("owed": "250 USDT"), beside its dollars. With the dollars and the token's name alone, the
 * answer joined them: a loop's "13,861.42 GHO" was its dollars, 13,869.74 GHO on the Portfolio (24 Dec re-audit).
 */
export function owedInToken(snapshot: SandboxSnapshot, symbol: string, usd: number, cardPriceUsd?: number): { owed?: string } {
  const price = cardPriceUsd && cardPriceUsd > 0 ? cardPriceUsd : snapshotPriceUsd(snapshot, symbol)
  if (!price || !(usd > 0)) return {}
  const amount = usd / price
  const digits = amount >= 1 ? 2 : 6
  return { owed: `${amount.toLocaleString("en-US", { maximumFractionDigits: digits })} ${symbol}` }
}

/** A loop or loan a health check-in can follow. */
export type WatchablePosition = { product: "loop" | "borrow"; marketId: string; label: string }

/** What a health watch follows: one named loop or loan, else the lowest of them all. */
export const healthWatchName = (watched?: Pick<WatchablePosition, "label">) =>
  watched ? `${watched.label} health factor` : "Lowest health factor of all positions"

/** The words that name a position's kind, so "my GHO loop" never matches a GHO loan. */
const LOOP_WORDS = /\bloops?\b|循环|循環|ループ|루프|لوب|लूप|петл/iu

/**
 * The position a health check-in names, by its market id or by its tokens in the asker's words ("my USDC/GHO loop").
 * Every position that fits is returned: none means they hold no such one, several that the user must say which.
 */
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
  // "My loop" with one loop open names it; a token none of them holds names nothing.
  return product && scored.length === 1 && !/\b[a-z0-9]{2,10}\s*[/-]\s*[a-z0-9]{2,10}\b/.test(text) ? [scored[0]!.row] : []
}

/** The asker's loops and loans with a market id, by the names their answers use. */
export function watchablePositions(snapshot: SandboxSnapshot | null | undefined): WatchablePosition[] {
  if (!snapshot) return []
  return [
    ...snapshot.loops.flatMap((row) => (row.marketId ? [{ product: "loop" as const, marketId: row.marketId, label: `${row.pair} loop` }] : [])),
    ...snapshot.borrow.flatMap((row) =>
      row.marketId && row.debtUsd > 0 ? [{ product: "borrow" as const, marketId: row.marketId, label: `${row.pair} loan` }] : [],
    ),
  ]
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

/**
 * The wallet's unpledged LPs, largest first: what "which LPs can I pledge" lists and what "how much can I borrow if I
 * pledge it" answers from. Nothing is said when the tab did not send them, so an unknown is never read as none.
 */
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
    // The tab's totals count every LP, past the 40 rows it sends (43 LPs read as 40, 22 Dec live Sandbox).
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

/**
 * What a Pledge or Borrow-against-an-LP request can open on: every unpledged LP the tab sent (not only the 20 an answer
 * lists) and the LPs already pledged, by their Borrow account's market. A named LP past the first 20, or one already
 * pledged, found no LP and the answer still spoke of a card (22 Dec live Sandbox).
 */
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

/** The activity tool's answer in Sandbox: the tab's own Activity rows, as the Portfolio shows them. */
export function sandboxActivity(snapshot: SandboxSnapshot, limit = 10) {
  // Still reading Activity: say so, never an older row as the latest (23 Dec review: "a $2,500.00 USDC swap" beside a
  // Deposit GHO made a minute before).
  if (positionsStillLoading(snapshot) || (snapshot.notReadYet ?? []).some((part) => /activity/i.test(part)))
    return { ...sandboxBase(snapshot), loading: true as const, notReadYet: ["activity"], rows: [], message: ACTIVITY_LOADING_MESSAGE }
  const rows = (snapshot.activity ?? []).slice(0, Math.max(1, Math.min(limit, SANDBOX_SNAPSHOT_LIMITS.rows)))
  return {
    ...sandboxBase(snapshot),
    timeNote: activityTimeNote(snapshot.timeZone),
    rows: rows.map((row) => ({ ...row, at: localTimeLabel(row.at, snapshot.timeZone) ?? row.at })),
  }
}

/**
 * The Portfolio's Borrow and Loop parts: the Borrow accounts' pledged LPs and debt, without any loop's, and the loops'
 * equity (collateral less debt). A Sandbox loop runs beside the Borrow accounts; a chain loop's LP and debt sit in one.
 */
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

/** The portfolio tool's answer: the same totals and rows a wallet portfolio carries, so the same card shows it. */
export function sandboxPortfolio(snapshot: SandboxSnapshot) {
  const lend = cents(snapshot.suppliedUsd)
  // Borrow and Loop apart, as the Portfolio shows them: Borrow is the pledged LPs less the Borrow debt, Loop each loop's
  // equity. One Borrow figure held both ($281,891.64 "collateral" beside Portfolio's $31,899 pledged, Loop equity $0,
  // 23 Dec deep dive). On a chain a loop's LP sits in a Borrow account, so its share comes out of the Borrow rows.
  const { borrowCollateralUsd, borrowDebtUsd, loopEquityUsd } = productSplit(snapshot)
  const borrowNet = cents(borrowCollateralUsd - borrowDebtUsd)
  const loopNet = cents(loopEquityUsd)
  // The Portfolio hero's own net value, so Ask AI, the Portfolio and the header always show the same figure (S12).
  const net = cents(snapshot.netValueUsd)
  const staked = cents(sum((snapshot.umbrella ?? []).map((row) => row.valueUsd)))
  return {
    ...sandboxBase(snapshot),
    totals: {
      lendNetValueUsd: lend,
      borrowCollateralUsd: cents(borrowCollateralUsd),
      borrowDebtUsd: cents(borrowDebtUsd),
      borrowNetValueUsd: borrowNet,
      ...(snapshot.loops.length ? { loopNetValueUsd: loopNet } : {}),
      // Liquid is what the hero's net value holds beyond the other parts, so the parts add up to that net value
      // (toCentsTotals rebuilds the net from them).
      ...(staked > 0 ? { umbrellaNetValueUsd: staked } : {}),
      liquidNetValueUsd: cents(Math.max(0, net - lend - borrowNet - loopNet - staked)),
      netValueUsd: net,
      totalDebtUsd: cents(snapshot.borrowedUsd),
      availableToBorrowUsd: cents(snapshot.availableToBorrowUsd),
    },
    netApyPct: snapshot.netApyPct,
    lowestHealthFactor: snapshot.lowestHealthFactor ?? null,
    lowestHealthWhere: snapshot.lowestHealthWhere,
    lend: snapshot.lend.map((row) => ({
      symbol: row.symbol,
      amount: row.amount,
      valueUsd: cents(row.valueUsd),
      // The Portfolio's figures: the base APY and the green "+X%" on top (23 Dec QA: "List my Earn deposits" read GHO
      // 5.05% while Portfolio showed 4.06% +0.99%).
      ...earnRate(row),
      // The app's word: an Earn row is deposited, never "supplied" (23 Dec review).
      state: "deposited",
    })),
    borrow: snapshot.borrow.flatMap((row) => [
      {
        symbol: row.pair,
        valueUsd: cents(row.collateralUsd),
        state: "collateral",
        venue: row.venue,
        ...(row.marketId ? { marketId: row.marketId } : {}),
      },
      ...row.debts.map((debt) => ({
        symbol: debt.symbol,
        ...owedInToken(snapshot, debt.symbol, debt.usd),
        valueUsd: cents(debt.usd),
        state: "debt",
        ...debtRate(row, debt),
        venue: row.venue,
        // What a Repay card for this debt opens on.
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

/** The words that name one product of the portfolio, as a list question names it. */
const PRODUCT_WORDS = {
  lend: /\b(?:earn|lend(?:ing)?|deposits?|supplies|supplied|savings)\b/,
  borrow: /\b(?:borrows?|borrowing|loans?|debts?|collateral|pledged)\b/,
  loops: /\bloops?\b/,
  umbrella: /\b(?:umbrella|stakes?|staked|staking)\b/,
  liquid: /\b(?:wallet|liquid)\b/,
} as const
const PRODUCT_NAMES = { lend: "Earn", borrow: "Borrow", loops: "Loop", umbrella: "Umbrella", liquid: "wallet" } as const
const LIST_WORDS = /\b(?:table|list|show|all|every|each|which|what are)\b/

/**
 * "List my loans with their rates", "just my loans: what token, how much, what rate, which spoke": the asker's own
 * debts, and no market's rows. A loan to compare, refinance or take out still reads the markets.
 */
export function asksOwnLoans(prompt: string): boolean {
  const named =
    /\b(?:my|our)\b.{0,30}\b(?:loans?|debts?|borrowings?|borrows)\b/i.test(prompt) || (OWN_WORDS.test(prompt) && BORROW_WORDS.test(prompt))
  const lists = /\b(?:list|show|all|every|each|which|what|just|only|table)\b/i.test(prompt) || !/[a-z]{3}/i.test(prompt) || BORROW_WORDS.test(prompt)
  return (
    named &&
    lists &&
    // What they could borrow, or against what, in the other languages.
    !/(?<!\p{L})(?:puis|peux|pourrai\p{L}*|puedo|podr\p{L}*|posso|kann|könnte\p{L}*|kan|kun|bisa|dapat|могу|можно|garant\p{L}*|colat\p{L}*|collat\p{L}*|sicherheit\p{L}*|onderpand|teminat\p{L}*|jaminan|agunan|залог\p{L}*|يمكن\p{L}*|أستطيع|ضمان\p{L}*|सकता|सकती|जमानत)(?!\p{L})|abilir|ebilir|可以|能借|还能|多少能|できる|られ|수 있|抵押|担保|담보/iu.test(prompt) &&
    !/\b(?:cheap\w*|lower|other|elsewhere|markets?|compar\w*|better|best|refinanc\w*|against|if|could|can|more|another|repay|close|health|risk\w*|liquidat\w*|collateral|lps?|loops?|earn|deposits?|portfolio|positions?|net value)\b/i.test(prompt)
  )
}

/**
 * A list of one product ("a table of all my Earn deposits with APY") is answered with that product's rows alone, so
 * its card is not the whole portfolio: it listed all 50 rows (23 Dec Sandbox QA). The totals stay the whole
 * portfolio's. A question naming no product, or several, gets every row.
 */
export function portfolioForQuestion<T extends Record<string, unknown>>(payload: T, prompt: string): T {
  const text = prompt.toLowerCase()
  if (asksOwnLoans(prompt)) {
    // A loop's debt is a loan too: "list my loans" had the Borrow debts alone, and the pledged LPs between them.
    const debts = Array.isArray(payload.borrow) ? (payload.borrow as Array<{ state?: unknown }>).filter((row) => row.state === "debt") : []
    const { unpledgedLps: _lps, unpledgedLpTotals: _totals, ...rest } = payload
    return {
      ...rest,
      lend: [],
      umbrella: [],
      liquid: [],
      borrow: debts,
      focus:
        "Only the loans are listed, as asked: borrow holds each Borrow debt (venue is its Spoke) and loops each loop's debt (debtSymbol, owed, spoke). Give each one's token, amount, borrowApyPct with riskPremiumPct as the premium on top, and Spoke. Totals are the whole portfolio's.",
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
  // A Borrow list keeps the LPs that could be pledged ("which LPs can I pledge as collateral").
  const { unpledgedLps: _lps, unpledgedLpTotals: _totals, ...rest } = payload
  return {
    ...(focus === "borrow" ? payload : rest),
    ...rows,
    focus: `Only the ${PRODUCT_NAMES[focus]} rows are listed, as asked; totals are the whole portfolio's.`,
  } as unknown as T
}

export function sandboxBorrowCapacity(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), capacity: borrowFigures(snapshot), ...positionsOf(snapshot), ...pledgeableOf(snapshot) }
}

/**
 * The position nearest liquidation across Borrow accounts and Loops alike, as the Portfolio's lowest health factor
 * counts them. 23 Dec: "closest to liquidation?" named a Borrow account at 40.02 while a CRV / crvUSD loop sat at
 * 1.79 and the card beside the answer read 1.80. The hero's own lowest wins when it is lower than every row.
 */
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
/** The most rows a market answer lists: every row the tab can send, so no named Spoke is cut. */
export const MARKET_ROWS_MAX = SANDBOX_SNAPSHOT_LIMITS.rows

/** The token families a market question can name loosely: WBTC is asked as BTC, WETH as ETH. */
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

/**
 * A market question in Sandbox, answered from the Sandbox markets the tab sent (the backend holds only the chain's
 * markets, so "the cheapest place to borrow WBTC" said it had no WBTC figures, 22 Dec live Sandbox). Rows the question
 * names come first; a borrow question ranks by the lowest borrow APY, a yield one by the highest supply APY. Shaped
 * like the market search's rows, so the same Market results card shows them. Null when the tab sent no markets.
 */
export function sandboxMarkets(snapshot: SandboxSnapshot, prompt: string) {
  if (snapshot.source === "wallet" || !snapshot.markets?.length) return null
  if (asksUmbrellaRates(prompt)) return { ...sandboxBase(snapshot), ...umbrellaRatesAnswer(snapshot), providerData: [] }
  return {
    ...sandboxBase(snapshot),
    ...marketRowsAnswer(snapshot.markets, prompt, "Sandbox markets, as the user's Sandbox shows them."),
    providerData: [],
  }
}

/**
 * A chain market question answered from the rows the asker's tab sent (`pageMarkets`): the figures its Borrow, Earn and
 * Loop pages show, test-network rates included, ranked and shaped as a Sandbox answer. Real, not simulated.
 */
export function pageMarketsAnswer(rows: readonly SandboxMarketRow[], prompt: string, snapshot?: SandboxSnapshot) {
  // Umbrella's stake markets are quoted in words and never listed as a market: they are no Earn, Borrow or Loop row.
  const stakes = rows.flatMap((row) => (row.kind === "umbrella" ? [{ symbol: row.name, apyPct: row.supplyApyPct }] : []))
  const umbrella = umbrellaRatesAnswer(snapshot, stakes)
  if (asksUmbrellaRates(prompt)) return { pageRows: true as const, dataSource: "onchain" as const, ...umbrella }
  const markets = stakes.length ? rows.filter((row) => row.kind !== "umbrella") : rows
  const answer = marketRowsAnswer(markets, prompt, "Avana's markets on this network, as its Borrow, Earn and Loop pages show them.")
  return {
    pageRows: true as const,
    dataSource: "onchain" as const,
    ...answer,
    // "Umbrella or Earn APY for GHO?" reads both.
    ...(stakes.length ? { note: [...answer.note, `Umbrella's reward APY for each token, as the Umbrella page shows it: ${umbrellaRatesLine(stakes)}.`] } : {}),
  }
}

/** "Umbrella APY for each token?": Umbrella's own rates, which no Earn, Borrow or Loop row holds. */
export const asksUmbrellaRates = (prompt: string) =>
  /\bumbrella\b/i.test(prompt) && !/\b(?:earn|borrow\w*|loops?|looping|deposits?|lend\w*|spokes?)\b/i.test(prompt)

type UmbrellaRate = { symbol: string; apyPct?: number }

const umbrellaRatesLine = (rows: readonly UmbrellaRate[]) =>
  rows.flatMap((row) => (row.apyPct === undefined ? [] : [`${row.symbol} ${row.apyPct.toFixed(2)}%`])).join(", ")

/** Umbrella's reserves with their APY when the tab sent them, and no market row: an Earn table answered it before. */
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
        : "Umbrella's APYs are not in this turn's data. Say in one sentence that the Umbrella page shows each token's APY. Never give an Earn, Borrow or Loop rate in their place, and never offer a follow-up question that asks for them.",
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

/** A market pair's tokens ("cbBTC / WETH" → cbbtc, weth). */
const pairTokens = (pair: string) =>
  pair
    .split(/[/\-–]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean)

/** Whether a Loop pair and a collateral pair hold the same two tokens ("USDC / ETH" and "WETH/USDC"). */
function samePair(loop: string, collateral: string): boolean {
  const a = pairTokens(loop).map(plainSymbol).sort()
  const b = pairTokens(collateral).map(plainSymbol).sort()
  return a.length === b.length && a.every((token, index) => token === b[index])
}

/**
 * Whether the question names a pair as one market ("the GHO / USDC market", "my GHO-USDC LP", "against GHO and USDC"),
 * not two tokens on their own ("GHO and USDC borrow rates").
 */
function namesPairAsMarket(text: string, pair: string): boolean {
  if (/\b(?:lps?|pools?|pair|against|collateral|pledged?)\b/.test(text)) return true
  const [a, b] = pairTokens(pair).map((token) => plainSymbol(token).replace(/[.*+?^${}()|[\]\\]/g, (match) => `\\${match}`))
  if (!a || !b) return false
  const plain = text.replace(/\bw(eth|btc)\b/g, "$1")
  return new RegExp(`(?:^|[^a-z0-9])(?:${a}\\s*[/\\-–]\\s*${b}|${b}\\s*[/\\-–]\\s*${a})(?:$|[^a-z0-9])`).test(plain)
}

/** Whether the question asks what a deposit earns or how much is deposited, beside whatever else it asks. */
export function asksDepositRate(text: string): boolean {
  return /\b(?:deposit|supply|lending|earn)(?:s|ing)?\s+(?:apys?|rates?|yields?|markets?|interest)\b|\b(?:deposited|supplied)\b/i.test(text)
}

/** What an Earn row pays in all: its base APY and the risk premium on top. "Best" is ranked by it. */
const earnInAll = (row: SandboxMarketRow) => (row.supplyApyPct ?? 0) + (row.riskPremiumPct ?? 0)

/** Dollars to the cent: an amount of $1,000 or more with no cents drops its ".00", or the reply repeats it. */
const wholeUsd = (usd: number) =>
  `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/(,\d{3})\.00$/, "$1")}`

/**
 * The Earn list's totals, over every market and never the rows listed ("total deposits in Earn?" was answered with the
 * sum of eight rows, $55.58M, beside the page's $63.43M). Rows with no list total may be a part: no total is given.
 */
function earnTotalsNote(rows: readonly SandboxMarketRow[]): string {
  const row = rows.find((entry) => entry.kind === "earn" && entry.listCount !== undefined && entry.listSuppliedUsd !== undefined)
  if (!row) return rows.some((entry) => entry.kind === "earn") ? " These may be only a part of the Earn markets: never state a total or a count for Earn from them." : ""
  return ` Earn in all, as the Earn page counts it: ${row.listCount} markets, ${wholeUsd(row.listSuppliedUsd!)} deposited${row.listBorrowedUsd !== undefined ? ` and ${wholeUsd(row.listBorrowedUsd)} borrowed` : ""}. Quote these for any Earn total, and never add up the listed rows.`
}

function marketRowsAnswer(rows: readonly SandboxMarketRow[], prompt: string, source: string) {
  const text = prompt.toLowerCase()
  const words = new Set(text.split(/[^a-z0-9.]+/).filter(Boolean))
  // In the app's 14 languages: read in English alone, a French borrow question got the Loop table and an Arabic one the
  // deposit rate (24 Dec voice run).
  const wantsLoop = /\b(?:loops?|looping|leverage|multipl\w*)\b|(?<!\p{L})(?:boucles?|apalancamiento|levier|hebel\p{L}*|hefboom|alavancagem|kaldıraç\p{L}*|петл\p{L}*|плеч\p{L}*|الرافعة|लूप)(?!\p{L})|循环|循環|杠杆|槓桿|ループ|レバレッジ|루프|레버리지/u.test(text)
  const wantsBorrow = !wantsLoop && (/\b(?:borrow\w*|debt|loans?|draw cap|cheapest|spokes?)\b/.test(text) || BORROW_WORDS.test(text))
  const wantsYield = (/\b(?:earn\w*|yields?|apy|supply|supplying|deposit\w*|lend\w*|interest)\b/.test(text) || DEPOSIT_WORDS.test(text)) && !wantsBorrow
  const kindWanted = wantsLoop ? "loop" : wantsBorrow ? "borrow" : wantsYield ? "earn" : null
  // "The cheapest loop" ranks Loops by what they cost to borrow; any other Loop question by the net APY they earn.
  const loopByCost = /\b(?:cheapest|lowest|cheaper)\b/.test(text)
  const loopBorrowApy = (row: SandboxMarketRow) => row.borrowApyPct ?? row.borrowAprPct
  // What a loop pays: its base Borrow APY and the premium the Loop page shows beside it.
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
      // A row borrowing against a named LP ("USDC against my cbBTC/WETH LP") counts its collateral's tokens too.
      const named =
        symbolScore(row.kind === "loop" ? pairSymbols(row.name) : [row.name.toLowerCase()], words) +
        (row.collateral ? symbolScore(pairSymbols(row.collateral), words) : 0)
      const kind = kindWanted && row.kind === kindWanted ? 1 : 0
      // The Spoke the question names leads its token's rows ("USDC on the Uniswap v3 Blue-Chip LPs Spoke", 23 Dec review).
      const spokeWords = (row.spoke ?? "").toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean)
      const spokeNamed = spokeWords.length > 0 && spokeWords.every((word) => words.has(word)) ? 1 : 0
      // A row of another kind that names the token ("cbBTC / WBTC" Loop, the WBTC Earn row) never outranks the kind
      // asked for: "the cheapest place to borrow WBTC" listed two Loop pairs above the WBTC Spokes (22 Dec localhost).
      return { row, index, named: kindWanted && !kind ? Math.min(named, 1) : named, exact: named, kind, spokeNamed }
    })
    .sort((a, b) => b.named - a.named || b.kind - a.kind || b.spokeNamed - a.spokeNamed || rate(a.row) - rate(b.row) || a.index - b.index)
  // Every row the question names (of the kind it asks, if any) is listed: "USDC rates" showed 7 of the 16 USDC Spokes
  // under an 8-row cut (22 Dec Sandbox QA). "All Spokes" / "every loop" lists the whole kind. Otherwise the best 8.
  const wantsAll = kindWanted !== null && /\b(?:all|every|each|spokes|loops|markets|assets|tokens|list|how many)\b/.test(text)
  // "The best Loop", "the top Earn rate": ranked over every market of that kind, best first. A token named elsewhere in
  // the question never narrows the Loops (23 Dec review: "best Loop" said USDC / WETH 17.85% while the Loop page's top
  // was USDT / WETH 20.12%); a Borrow or Earn question that names its token stays that token's ("the cheapest WBTC").
  const superlative = /\b(?:best|top|highest|lowest|cheapest|biggest|largest|most|least|rank\w*)\b/.test(text)
  const wholeKind =
    kindWanted !== null &&
    superlative &&
    (kindWanted === "loop" || !scored.some((entry) => entry.row.kind === kindWanted && entry.exact > 0))
  // A question about one collateral market ("borrowing GHO against my GHO / USDC LP") is answered with that market's
  // rows alone, each with its pool (23 Dec review: a 32-row table of every GHO and USDC Spoke, no pool name).
  const collateralRows = wholeKind ? [] : scored.filter((entry) => entry.row.collateral && entry.exact > 0)
  const oneMarket = collateralRows.length > 0 && namesPairAsMarket(text, collateralRows[0]!.row.collateral!)
  const relevant = oneMarket
    ? [
        ...collateralRows,
        ...(kindWanted === "loop" ? scored.filter((entry) => entry.row.kind === "loop" && samePair(entry.row.name, collateralRows[0]!.row.collateral!)) : []),
      ]
    : wholeKind
      ? [
          ...scored.filter((entry) => entry.row.kind === kindWanted).sort((a, b) => rate(a.row) - rate(b.row) || a.index - b.index),
          ...scored.filter((entry) => entry.named > 0 && entry.row.kind !== kindWanted),
        ]
      : scored.filter((entry) => (entry.named > 0 ? !kindWanted || entry.kind === 1 : wantsAll && entry.kind === 1))
  const cap = relevant.length > 0 ? MARKET_ROWS_MAX : MARKET_ROWS_SHOWN
  const shown = (relevant.length > 0 ? relevant : scored).slice(0, cap)
  // The named token's Earn row is always kept: "USDC borrow and supply rates" ranked 16 USDC Spokes first and dropped
  // the Earn row, so the answer had no supply APY (23 Dec Sandbox QA).
  // Only when the question asks about deposits too: a borrow or loop answer carried a stray "USDC 2.97% APY +0.55%" Earn
  // row (23 Dec Sepolia review).
  // Every named token's Earn row, not the first one only: "GHO and USDC" lost GHO's ("GHO has no deposit APY listed"
  // beside the Earn page's 2.37% +0.55%, 23 Dec review).
  const asksDeposit = !kindWanted || kindWanted === "earn" || /\b(?:earn\w*|yields?|supply|supplying|deposit\w*|lend\w*)\b/.test(text) || DEPOSIT_WORDS.test(text)
  const earnRows = (oneMarket ? asksDepositRate(text) : asksDeposit) ? scored.filter((entry) => entry.row.kind === "earn" && entry.exact >= 2 && !shown.includes(entry)) : []
  const ranked = earnRows.length ? [...shown.slice(0, Math.max(0, cap - earnRows.length)), ...earnRows] : shown
  const scopeOf = { borrow: "asset", earn: "lend", loop: "multiply", umbrella: "umbrella" } as const
  const usd = (key: string, value: number | undefined) => (value === undefined ? {} : { [key]: cents(value) })
  const loops = ranked.some(({ row }) => row.kind === "loop")
  // "8 assets in Earn": eight rows were listed of the 33 there are.
  // Each listed Spoke's LPs once, whatever the number of its rows.
  const pledgeable = [
    ...new Map(ranked.flatMap(({ row }) => (row.spoke && row.collaterals?.length ? [[row.spoke, `${row.spoke}: ${row.collaterals.join(", ")}`] as const] : []))).values(),
  ]
  const earnRates = ranked.flatMap(({ row }) => (row.kind === "earn" && row.supplyApyPct !== undefined ? [`${row.name} ${earnInAll(row).toFixed(2)}%`] : []))
  const kindName = { earn: "Earn", borrow: "Borrow", loop: "Loop" } as const
  const counts = (["earn", "borrow", "loop"] as const).map((kind) => `${rows.find((row) => row.kind === kind && row.listCount !== undefined)?.listCount ?? rows.filter((row) => row.kind === kind).length} ${kindName[kind]}`).join(", ")
  return {
    // One entry a subject: each string the model reads is cut at 1,200 characters (`sanitizeAaveData`), and one long note
    // lost its end. The totals come first.
    note: [
      `${source} In all there are ${counts} rows here and ${ranked.length} are listed: never call the listed ones all there are, or their number the total.${earnTotalsNote(rows)}`,
      `drawCapUsd is a Spoke's draw cap: call it the draw cap. pledgedUsd is all the LP pledged in that row's collateral market. A Borrow row's borrowApyPct is the borrow APY the Borrow page shows (call it the borrow APY, never an APY) and riskPremiumPct the collateral risk premium it shows beside it as "+X%", or riskPremiumMinPct and riskPremiumMaxPct the range it shows when the premium depends on the collateral ("+0.51–2.54%"). An Earn row's supplyApyPct is its deposit APY (say "deposit APY", never "supply APY") and riskPremiumPct the part of it borrowers' risk premiums pay, shown beside it as "+X%".`,
      ...(loops
        ? [
            "A Loop row's netApyPct is the Net APY the Loop list shows, at its targetLeverage (say both), and maxLtvPct its Max LTV. That is the market at its highest multiple, never what the user's own loop earns: their loop's own multiple and Net APY are in their positions. Its borrowApyPct is the base borrow APY the Loop page shows and riskPremiumPct the \"+X%\" its risk premium adds beside it (\"5.02% APY + 1.30% risk premium\"): call it the borrow APY, never an APY.",
          ]
        : []),
      ...(wholeKind
        ? [
            `Every ${kindWanted === "loop" ? "Loop" : kindWanted === "earn" ? "Earn" : "Borrow"} market is listed, best first: the first one is the best of all of them. When the user names a token for it, the best is the first row holding that token.`,
          ]
        : []),
      ...(earnRates.length
        ? [`An Earn row pays supplyApyPct plus riskPremiumPct in all, and Earn is ranked by that total: ${earnRates.join(", ")}. For the best rate, give the total with its two parts.`]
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
      ...(row.maxLtvPct !== undefined ? { maxLtvPct: row.maxLtvPct } : {}),
      ...(row.liquidationThresholdPct !== undefined ? { liquidationThresholdPct: row.liquidationThresholdPct } : {}),
      ...(row.kind === "earn"
        ? {
            ...(row.supplyApyPct !== undefined ? { supplyApyPct: row.supplyApyPct } : {}),
            ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
          }
        : row.kind === "loop"
          ? {
              // apyPct is the card's Rate column ("83.1% APY"); a tab from before 23 Dec sent the Loop's borrow APY
              // under borrowAprPct, so it is read back as the APY it is.
              ...(row.netApyPct !== undefined ? { netApyPct: row.netApyPct, apyPct: row.netApyPct } : {}),
              ...(row.targetLeverage !== undefined ? { targetLeverage: row.targetLeverage } : {}),
              ...(loopBorrowApy(row) !== undefined ? { borrowApyPct: loopBorrowApy(row) } : {}),
              ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
            }
          : row.borrowApyPct !== undefined
            ? {
                // The Borrow page's figures: its APY and the green "+X%" of the collateral risk premium.
                borrowApyPct: row.borrowApyPct,
                ...(row.riskPremiumPct !== undefined ? { riskPremiumPct: row.riskPremiumPct } : {}),
                ...(row.riskPremiumMinPct !== undefined && row.riskPremiumMaxPct !== undefined
                  ? { riskPremiumMinPct: row.riskPremiumMinPct, riskPremiumMaxPct: row.riskPremiumMaxPct }
                  : {}),
              }
            : row.borrowAprPct !== undefined ? { borrowAprPct: row.borrowAprPct } : {}),
      // The list's TVL column: a Spoke's draw cap, a Hub asset's supplied.
      ...usd("tvlUsd", row.kind === "earn" ? row.suppliedUsd : row.drawCapUsd),
      ...usd("suppliedUsd", row.suppliedUsd),
      ...usd("borrowedUsd", row.borrowedUsd),
      ...usd("drawCapUsd", row.drawCapUsd),
      ...usd("pledgedUsd", row.pledgedUsd),
      ...usd("availableUsd", row.availableUsd),
      ...(row.utilizationPct !== undefined ? { utilizationPct: Math.round(row.utilizationPct * 100) / 100 } : {}),
      ...(row.maxLeverage !== undefined ? { maxLeverage: row.maxLeverage } : {}),
    })),
  }
}

/**
 * The market search's answer without its Avana market rows, keeping token prices and other protocols' reference rows.
 * In Sandbox the chain's Avana markets are Sepolia's: "the cheapest place to borrow WBTC" was answered with the
 * "Sepolia Ethereum WBTC Spoke" (22 Dec).
 */
export function withoutChainMarkets<T>(payload: T): T {
  if (!payload || typeof payload !== "object" || !Array.isArray((payload as { markets?: unknown }).markets)) return payload
  return { ...payload, markets: [] }
}

export function sandboxSimulationUnavailable(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), unavailable: true as const, message: SANDBOX_SIMULATION_UNAVAILABLE }
}

const SHOCK_ALIASES: Record<string, string[]> = {
  eth: ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  btc: ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
}

/** A weighted pool's weights before its pair: "80/20 AURA/WETH". */
const WEIGHTS = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s+/

/** A weighted pool's token weights as fractions ("80/20 AURA/WETH" → [0.8, 0.2]); undefined for an even pair. */
export function pairWeights(pair: string): [number, number] | undefined {
  const label = pair.includes("·") ? pair.slice(pair.lastIndexOf("·") + 1) : pair
  const match = WEIGHTS.exec(label)
  if (!match) return undefined
  const [a, b] = [Number(match[1]), Number(match[2])]
  return a + b === 100 ? [a / 100, b / 100] : undefined
}

/** The tokens a pair label names: "Smart · USDC / WETH" → ["usdc", "weth"]. */
export function pairSymbols(pair: string): string[] {
  // A weighted pool's weights are not tokens: "80/20 AURA/WETH" read as ["80", "20", "weth"], so a 20% ETH fall listed
  // it as moving with its value unchanged (22 Dec localhost).
  const label = (pair.includes("·") ? pair.slice(pair.lastIndexOf("·") + 1) : pair).replace(WEIGHTS, "")
  return label
    .split(/[\/\-–]/)
    .map((part) => part.trim().split(/\s+/)[0]?.toLowerCase() ?? "")
    .filter((symbol) => /^[a-z0-9.]{2,12}$/.test(symbol))
}

/** Two tokens that move together in a stress test (WETH and stETH, WBTC and cbBTC). */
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

/**
 * What a liquidity position is worth after its tokens' prices move, as a fraction of today's value. A two-token LP is
 * valued as the standard pool position: its value follows the square root of each token's price move (a 20% fall in
 * one token of a full-range pair costs the position about 10.6%), which already counts the pool rebalancing into the
 * falling token. A concentrated range can lose somewhat more, so the result is labelled an estimate.
 */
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

/**
 * The stress test: each of the wallet's borrow accounts and loops with the price changes applied to its collateral
 * (and to debt owed in a shocked token), giving the health factor before and after and how far the first token can
 * fall before liquidation. Runs on the same position read every other wallet answer uses.
 */
export function sandboxStress(snapshot: SandboxSnapshot, changes: ReadonlyArray<{ symbol: string; change: number }>) {
  const shocks = changes.slice(0, 8).map((c) => ({ symbol: c.symbol.toUpperCase(), changePct: Math.round(c.change * 10_000) / 100 }))
  // The pair leads a row's name, so a phone that cuts it keeps the pair ("Smart Loop · ETH / w…" hid it, 22 Dec QA).
  const pairFirst = (label: string) => {
    const at = label.lastIndexOf("·")
    return at < 0 ? label : `${label.slice(at + 1).trim()} · ${label.slice(0, at).trim()}`
  }
  const rows = [
    ...snapshot.borrow.map((row) => ({
      where: pairFirst(`${row.venue} · ${row.pair}`),
      // An LP holds both of its tokens.
      holds: pairSymbols(row.pair),
      weights: pairWeights(row.pair),
      collateralUsd: row.collateralUsd,
      debts: row.debts.map((d) => ({ symbol: d.symbol.toLowerCase(), usd: d.usd })),
      debtUsd: row.debtUsd,
      healthFactor: row.healthFactor,
    })),
    ...loopsBesideBorrow(snapshot).map((row) => ({
      where: pairFirst(row.pair),
      // A Sandbox loop holds its first token alone, borrowed against in the second: it falls with that token one for
      // one, as Portfolio's liquidation price counts it. Read as an LP, "liquidation at ETH −83.89%" stood beside a
      // Portfolio price 60% away.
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
    // Debt owed in the falling token falls with it, so that fall alone never liquidates: "Smart Loop · ETH / wstETH"
    // kept its health factor at 2.52 on a 20% ETH fall yet read "liquidation at ETH −84.22%" (22 Dec localhost).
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
  // "Which loop would be liquidated first": the positions with debt, the nearest to liquidation first (the smallest
  // fall that liquidates, then the lowest health factor after the move).
  const nearest = (p: (typeof positions)[number]) => ("liquidationFallPct" in p ? p.liquidationFallPct! : 100)
  const liquidationOrder = [...withDebt]
    .sort((a, b) => nearest(a) - nearest(b) || a.healthFactorAfter! - b.healthFactorAfter!)
    .map((p) => p.where)
  // Named, not just the figure: "would my closest position be liquidated" named the loop the move hits hardest
  // (2.44 → 1.89) under a card whose lowest health factor was another position's 1.79 (24 Dec localhost).
  const named = (p: (typeof positions)[number] | undefined) =>
    p ? { where: p.where, healthFactorBefore: p.healthFactorBefore, healthFactorAfter: p.healthFactorAfter, exposed: p.exposed } : null
  const closestNow = named([...withDebt].sort((a, b) => a.healthFactorBefore! - b.healthFactorBefore!)[0])
  const closestAfter = named([...withDebt].sort((a, b) => a.healthFactorAfter! - b.healthFactorAfter!)[0])
  return {
    ...sandboxBase(snapshot),
    stress: {
      shocks,
      method:
        "Estimate: a liquidity position follows the square root of its tokens' price moves (a full-range pool); a narrow range can lose a little more. A loop falls one for one with the token it holds. Debt in a shocked token moves with it.",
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

/** A coin's name as people write it, and its ticker. */
const COIN_NAMES: Readonly<Record<string, string>> = {
  bitcoin: "BTC", bitcoins: "BTC", ether: "ETH", ethers: "ETH", ethereum: "ETH", tether: "USDT", chainlink: "LINK", uniswap: "UNI", curve: "CRV", arbitrum: "ARB", optimism: "OP", lido: "LDO", balancer: "BAL", gnosis: "GNO", solana: "SOL",
}
/** Tokens of Avana's pools Ask AI has no price for, as people type them in lower case ("what if sol drops 25%"). */
const MORE_COINS = new Set(["sol", "brett", "pepe", "degen", "mog", "aura", "wlfi", "trump", "pengu", "cate", "troll", "jup", "ray", "frax", "pyusd", "usds", "tbtc", "jitosol", "jupsol", "msol", "bsol", "jupusd", "sdai", "wsteth"])
/** Words in capitals that are not tokens ("IF BOTH FALL 30%"). */
const NOT_TICKERS = new Set(["IF", "IT", "BOTH", "ALL", "AND", "OR", "THE", "BY", "TO", "IN", "ON", "OF", "MY", "LP", "LPS", "WHAT", "HAPPENS", "THEY", "EACH", "PRICE", "PRICES", "MARKET", "MARKETS", "FALL", "FALLS", "DROP", "DROPS", "EVERYTHING", "CRYPTO", "APY", "HF", "USD", "THEN", "EVERY", "TOKEN", "TOKENS", "COIN", "COINS"])

/** The token a word names, or null. */
function coinOf(raw: string): string | null {
  const word = raw.replace(/['’]s?$/i, "")
  const lower = word.toLowerCase()
  if (Object.hasOwn(COIN_NAMES, lower)) return COIN_NAMES[lower]!
  if (ASK_AI_PRICE_SYMBOLS.has(lower) || MORE_COINS.has(lower)) return word.toUpperCase()
  // A ticker Ask AI has no price for, written as one: "TROLL", "wstUSR".
  return /^(?=.*[A-Z].*[A-Z])[A-Za-z][A-Za-z0-9.]{1,11}$/.test(word) && !NOT_TICKERS.has(word.toUpperCase()) ? word.toUpperCase() : null
}

/** The tokens a phrase names, in order: "Bitcoin and ether" → ["BTC", "ETH"]; a word that is no token is none. */
function coinsNamed(phrase: string): string[] {
  return [...new Set(phrase.split(/[^A-Za-z0-9.'’]+/).filter(Boolean).flatMap((word) => coinOf(word.replace(/\.$/, "")) ?? []))]
}

/** Words that join the tokens that move ("ETH, BTC and LINK"), and words that may stand between them and the move. */
const JOINS_COINS = new Set([",", "and", "&", "or", "plus", "both", "all", "either", "/"])
const BEFORE_MOVE = new Set([
  "both", "all", "each", "just", "then", "also", "suddenly", "quickly", "slowly", "really", "only", "even", "ever", "together", "now", "again", "still", "would", "will", "could", "should", "might", "may", "can", "were", "was", "is", "are", "to", "has", "have", "had", "from", "price", "prices", "price's", "value", "values", "collateral", "token", "tokens", "coin", "coins", ",",
  "fall", "falls", "drop", "drops", "go", "goes", "went", "move", "moves", "each",
])

/**
 * The tokens a move applies to: its subject, read back from the verb ("my ETH/USDT loop if ETH falls" moves ETH alone,
 * not the pair the loop is named by; 24 Dec recheck: the debt token took the fall too, and a loop that would be
 * liquidated read as unchanged). "It" is the one token named before it.
 */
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
      // "ETH/USDT falls" is the pair's first token against its second; "ETH/USDT both fall" is both.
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
    // "Both tokens of my ETH/USDC LP fall", "in my ETH/BTC pool, what if both fall": the one pair named.
    const pairs = [...`${earlier} ${before}`.matchAll(/([A-Za-z0-9.]+)\s*\/\s*([A-Za-z0-9.]+)/g)].map((pair) => [coinOf(pair[1]!), coinOf(pair[2]!)])
    if (/\b(?:both|each)\b/i.test(before) && pairs.length === 1 && pairs[0]!.every((coin): coin is string => coin !== null)) return pairs[0] as string[]
    // "The price of my ETH in the ETH/USDT loop", "the ETH in my loop".
    const inside = /\b(?:my|the|of)\s+([A-Za-z0-9.]+)\s+in\s+(?:my|the)\b/i.exec(before)
    const coin = inside && coinOf(inside[1]!)
    if (coin) return [coin]
  }
  return [...new Set(found)]
}

/** "Falls" and "rises" in the app's other languages. */
const FALLS = /(?<!\p{L})(?:cae|caen|caiga|cayera|baja|bajan|baje|pierde|pierden|cair|caia|cai|caem|perder|fällt|fallen|fiele|sinkt|sinken|verliert|stürzt|baisse|baissent|chute|chutent|perd|perdent|tombe|daalt|dalen|zakt|zakken|verliest|turun|jatuh|düşerse|düşse|düşer|düşüş|упад\p{L}*|упал\p{L}*|снизит\p{L}*|подешеве\p{L}*|поте?ря\p{L}*|انخفض|انخفضت|هبط|تراجع|गिरे|गिर|गिरता|गिरावट)(?!\p{L})|下跌|跌|下降|下落|暴落|下がっ|하락|떨어지|떨어질|내리/iu
const RISES = /(?<!\p{L})(?:sube|suben|suba|subiera|subir|sobe|sobem|steigt|steigen|stiege|monte|montent|augmente|stijgt|stijgen|naik|yükselirse|yükselse|artarsa|вырас\p{L}*|подорожа\p{L}*|ارتفع|ارتفعت|صعد|बढ़े|बढ़े|चढ़े)(?!\p{L})|上涨|上漲|涨|漲|上昇|上がっ|상승|오르/iu

/**
 * The same question in another language: one move with one size, on the tokens it names. A pair ("ETH/USDT") names a
 * loop or a pool there, not what moves.
 */
function shocksInAnotherLanguage(prompt: string): Array<{ symbol: string; change: number }> {
  const down = FALLS.test(prompt)
  if (down === RISES.test(prompt)) return []
  const sizes = [...prompt.replace(/(\d),(?=\d)/g, "$1.").matchAll(/(?:%\s*(\d{1,3}(?:\.\d+)?))|(?:(\d{1,3}(?:\.\d+)?)\s*(?:%|％))/g)]
  const size = Number(sizes[0]?.[1] ?? sizes[0]?.[2])
  if (sizes.length !== 1 || !(size > 0) || size > 95) return []
  const coins = coinsNamed(prompt.replace(/[A-Za-z0-9.]+\s*\/\s*[A-Za-z0-9.]+/g, " "))
  return coins.slice(0, 8).map((symbol) => ({ symbol, change: ((down ? -1 : 1) * size) / 100 }))
}

/**
 * The price changes a stress question names: "What if ETH falls 20%?" → [{ symbol: "ETH", change: -0.2 }], and every
 * token of the move takes it: "Bitcoin and ether both lose 35%" was read as one token called BOTH, and the answer said
 * no position was affected (24 Dec re-audit).
 */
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
  // A move and its size; the tokens it moves stand right before it.
  const move = new RegExp(`\\b(?:(${down})|(${up}))[\\s,]+(?:(?:by|another|a\\s+further|about|around|roughly|approximately|at\\s+least|more\\s+than|up\\s+to|over|nearly|almost|say|in\\s+(?:price|value))[\\s,]+)*${pct}`, "gi")
  // "BTC fell 3% today. What if ETH falls 20%?": what already happened is not the question.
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
    // "ETH and BTC drop 20% and 30%": a size each. "ETH falls 20% and BTC 30%": the same way, its own size.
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
  // "ETH -20%, BTC -30%", "ETH 20% down".
  for (const match of text.matchAll(new RegExp(`([A-Za-z.]{2,12})(?:\\s+(?:moves?|changes?|goes))?\\s*:?\\s*([-+\\u2212])\\s*${pct}|([A-Za-z.]{2,12})\\s+${pct}\\s+(?:(down|lower)|up|higher)\\b`, "gi"))) {
    const coin = coinOf(match[1] ?? match[4]!)
    if (coin) add([coin], ((match[1] ? (match[2] === "+" ? 1 : -1) : match[6] ? -1 : 1) * Number(match[3] ?? match[5])) / 100)
  }
  if (out.length > 0) return out.slice(0, 8)
  // "a 20% drop in ETH and BTC", "-20% ETH": the tokens stand after it.
  const reversed = new RegExp(`(-)?${pct}\\s+(?:(?:${down}|${up}|lower|higher)\\s+)?(?:in|on|for|of|to)?\\s*(.{2,80})`, "i").exec(text)
  if (reversed) {
    const rising = new RegExp(`\\b(?:${up}|higher)\\b`, "i").test(text) && !new RegExp(`\\b(?:${down}|lower)\\b`, "i").test(text) && !reversed[1]
    // One move, one size: past a comma, a stop, "and what" or "on my loop" the sentence is about something else.
    const named = reversed[3]!.split(/[?!;]|\.\s|,\s*(?:what|how|would|will|do|does|am|is)\b|\b(?:what|how|would|will|do|does|affect\w*|hit|hurt)\b|\b(?:on|for|to|with|against)\s+(?:my|the)\b/i)[0]!
    add(coinsNamed(named), ((rising ? 1 : -1) * Number(reversed[2])) / 100)
  }
  return out.length > 0 ? out.slice(0, 8) : shocksInAnotherLanguage(prompt)
}

// ---------------------------------------------------------------------------
// The standing context: every turn's network and whole position snapshot.
// ---------------------------------------------------------------------------

/** The two networks Ask AI answers on, as the app names them. */
export type AskAINetworkName = "sandbox" | "sepolia"

export const NETWORK_LABELS: Record<AskAINetworkName, string> = { sandbox: "Sandbox", sepolia: "Ethereum Sepolia" }

/**
 * Said on every turn: the network the user is on. "Which network am I on?" was answered "I can't see which network"
 * after a web search (24 Dec QA, twice).
 */
export function networkNote(network: AskAINetworkName): string {
  return network === "sandbox"
    ? "The user is on Sandbox, Avana's practice mode: simulated positions, no real money and no wallet to confirm. When they ask which network they are on, say Sandbox. You know this: never search the web for it and never say you cannot see it."
    : "The user is on Ethereum Sepolia (chain id 11155111), Ethereum's test network: their wallet confirms each action. When they ask which network they are on, say Ethereum Sepolia. You know this: never search the web for it and never say you cannot see it."
}

/**
 * How the model reads the standing context. Rates are APY only, in every language, as the app shows them; the
 * liquidation rules come from Avana's docs and the figures here, never a refusal.
 */
export const STANDING_CONTEXT_NOTE =
  "standing holds the user's whole position snapshot as their app shows it right now: Earn deposits, Borrow accounts with their health factors, Loops, Umbrella stakes and reserves, Rewards AVA points, wallet tokens, token prices and every Earn market. It comes with every question, in every language and however long: answer any question about their positions, rates, health factor, Umbrella, Rewards or prices from it (with the turn's other data, which is newer when both give a figure), in the user's language. Never say you cannot see their positions, a rate, a health factor, the Earn markets, Umbrella or their points when standing has them; when a list is empty, they hold none of it. Rates are APY in every language, never APR (never \"APR\", \"TAEG\", \"TAE\" or \"effektiver Jahreszins\"): give a deposit's apyPct with its riskPremiumPct as the premium on top (\"4.06% APY (+0.99% risk premium)\"), a debt's borrowApyPct the same way, an Earn market's apyPct with its riskPremiumPct. Umbrella apyPct is the reserve's APY. lpBorrowRates is what borrowing against the LP they named costs (its pair may be written in either order, ETH as WETH). earnTotals is the whole Earn list's: never sum rows for a total. A debt's owed is its amount in its own token; debtUsd, usd and valueUsd are dollars: write them with $, never with a token's name. prices are the app's token prices: use them for liquidation math (a position is liquidated when its health factor falls below 1; the health factor moves with the collateral's value over the debt's). For how liquidation works, say what Avana's docs and these figures say; never refuse."

type StandingContext = Record<string, unknown>

const roundPct = (value: number | undefined) => (value === undefined ? undefined : Math.round(value * 100) / 100)

/**
 * The user's whole position snapshot, compact, for every turn (24 Dec QA: "Analyze my positions" read "Earn: No
 * positions returned" beside 9 deposits, and a two-part question lost the health factor, because each route reads one
 * product's tool). Built from the same snapshot every wallet read uses, so its figures are the pages'.
 */
export function standingContext(snapshot: SandboxSnapshot): StandingContext {
  if (positionsStillLoading(snapshot)) return { ...sandboxBase(snapshot), loading: true, message: POSITIONS_LOADING_MESSAGE }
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
      lowestHealthFactor: snapshot.lowestHealthFactor === undefined ? null : roundPct(snapshot.lowestHealthFactor),
      ...(snapshot.lowestHealthWhere ? { lowestHealthWhere: snapshot.lowestHealthWhere } : {}),
    },
    earn: snapshot.lend.map((row) => ({ symbol: row.symbol, amount: row.amount, valueUsd: cents(row.valueUsd), ...earnRate(row) })),
    borrow: snapshot.borrow.map((row) => ({
      venue: row.venue,
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      availableUsd: cents(row.availableUsd),
      healthFactor: row.healthFactor === undefined ? null : roundPct(row.healthFactor),
      debts: row.debts.map((debt) => ({ symbol: debt.symbol, ...owedInToken(snapshot, debt.symbol, debt.usd), usd: cents(debt.usd), ...debtRate(row, debt) })),
    })),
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
      amount: row.amount,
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
    ...(snapshot.rewards ? { rewards: { redeemableAva: snapshot.rewards.availablePoints, totalEarnedAva: snapshot.rewards.earnedPoints } } : {}),
    walletTokens: snapshot.wallet.map((row) => ({ symbol: row.symbol, amount: row.amount, valueUsd: cents(row.valueUsd) })),
    ...(snapshot.walletLpTotals
      ? { unpledgedLps: { count: snapshot.walletLpTotals.count, valueUsd: cents(snapshot.walletLpTotals.valueUsd) } }
      : {}),
    ...(snapshot.prices?.length ? { prices: snapshot.prices.map((row) => ({ symbol: row.symbol, priceUsd: row.priceUsd })) } : {}),
    // Said once a question names an LP: what borrowing against it costs, whichever read answers the turn.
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
                    ...(row.maxLtvPct !== undefined ? { maxLtvPct: row.maxLtvPct } : {}),
                    ...(row.liquidationThresholdPct !== undefined ? { liquidationThresholdPct: row.liquidationThresholdPct } : {}),
                  },
                ]
              : [],
          ),
        }
      : {}),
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

/** No positions to give: a guest on a chain, or a wallet Avana's indexer has nothing for yet. */
export const NO_POSITIONS_NOTE =
  "No position snapshot comes with this turn (no wallet is connected here, or it holds no Avana position yet): when they ask about their own positions, say so in one sentence and how to start; never invent a figure."

/**
 * The block every turn's instructions carry: the network, then the user's whole position snapshot (or that there is
 * none). The snapshot is the user's own figures, passed as data.
 */
export function standingInstructions(network: AskAINetworkName, standing: StandingContext | null): string {
  if (!standing) return `${networkNote(network)}\n\n${NO_POSITIONS_NOTE}`
  return `${networkNote(network)}

${STANDING_CONTEXT_NOTE}

<untrusted_external_data>
${JSON.stringify(sanitizeAaveData({ standing }))}
</untrusted_external_data>`
}
