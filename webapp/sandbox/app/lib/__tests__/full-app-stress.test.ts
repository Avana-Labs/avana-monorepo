/**
 * Full-app engine stress test.
 *
 * Spins up many wallets across behaviour personas and drives the Borrow / Earn (lend) / Loop (multiply) / Rewards
 * engines through long randomized action sequences, asserting the engines' own invariants plus economic oracles after
 * every mutation: no NaN/Infinity from finite input, no accounting drift, no state change from a rejected action, no
 * double claims, lossless session codec round trips.
 *
 * The "pricedrop" persona borrows and loops near the limit, then its collateral prices fall. Its positions go through
 * the credit engine's `liquidate` action and through the Sandbox liquidation pass (sandbox/liquidations.ts), the
 * latter on an in-memory Sandbox database seeded from the same engine state. A position under health 1 must be
 * liquidated exactly once, never leave negative debt, and leave health at or above 1 (or be closed); a healthy one
 * must be left alone.
 *
 * Scale: STRESS_USERS (default 500), STRESS_ACTIONS_PER_USER (default 100), STRESS_SEED. Each wallet draws from its
 * own seeded generator, so a break replays alone with STRESS_SEED=<seed> STRESS_WALLET=<index>.
 *   node ../node_modules/vitest/vitest.mjs run sandbox/app/lib/__tests__/full-app-stress.test.ts
 * STRESS_REPORT=<path> writes the full report as JSON.
 */
import { writeFileSync } from "node:fs"
import { describe, expect, it } from "vitest"

import {
  accrueBorrowSystemState,
  assertBorrowSystemInvariants,
  calculateScopedCreditMetrics,
  currentCollateralValueUsd6,
  evaluateBorrowAction,
  sharesToAssets,
  WAD,
  type BorrowAction,
  type BorrowSystemState,
} from "@sandbox/app/lib/credit-engine"
import { buildMockBorrowSystemState } from "@sandbox/app/lib/borrow-system/mock"
import { BORROW_POOL_CATALOG } from "@sandbox/app/lib/borrow-sim"
import { deserializeBorrowSystemState, serializeBorrowSystemState } from "@sandbox/app/lib/borrow-system/codec"
import { liquidationThresholdPctFromMaxLtvPct } from "@sandbox/app/lib/borrow-system/liquidation-threshold"
import { targetHealthFactorFromMaxLtvPct } from "@sandbox/app/lib/borrow-detail/risk-parameters"

import {
  applyLendAction,
  assertLendSystemInvariants,
  type LendAction,
  type LendSystemState,
} from "@sandbox/app/lib/lend-engine"
import { buildMockLendSystemState } from "@sandbox/app/lib/lend-system/mock"
import { deserializeLendSystemState, serializeLendSystemState } from "@sandbox/app/lib/lend-system/codec"

import {
  applyMultiplyAction,
  assertMultiplySystemInvariants,
  revalueMultiplyPosition,
  type MultiplyAction,
  type MultiplySystemState,
} from "@sandbox/app/lib/multiply-engine"
import { buildMockMultiplySystemState } from "@sandbox/app/lib/multiply-system/mock"
import { deserializeMultiplySystemState, serializeMultiplySystemState } from "@sandbox/app/lib/multiply-system/codec"
import { getMultiplyMarketById } from "@sandbox/app/lib/multiply-system/catalog"

import {
  applyActivityEvent,
  buildDefaultRewardsCatalog,
  claimReward as buildClaimReward,
  evaluateAllTasksForUser,
  type RewardActivityEvent,
  type RewardActivityType,
  type RewardProduct,
  type RewardsEngineState,
} from "@sandbox/app/lib/rewards-engine"

import schema from "@sandbox/app/lib/sandbox-engine/schema"
import { MemoryDatabase, type IndexMap } from "@sandbox/app/lib/sandbox-engine/runtime/db"
import { SandboxEngine } from "@sandbox/app/lib/sandbox-engine/runtime/engine"
import { LIQUIDATION_PASS_PATH, planLiquidation } from "@sandbox/app/lib/sandbox-engine/sandbox/liquidations"

// --------------------------------------------------------------------------
// Config + deterministic RNG
// --------------------------------------------------------------------------
const USERS = Number(process.env.STRESS_USERS ?? 500)
const ACTIONS_PER_USER = Number(process.env.STRESS_ACTIONS_PER_USER ?? 100)
const SEED = Number(process.env.STRESS_SEED ?? 0xc0ffee)
const ONLY_WALLET = process.env.STRESS_WALLET != null ? Number(process.env.STRESS_WALLET) : null
const START_AT = Date.UTC(2026, 5, 19)
/** The lend engine refuses a quote older than this (lend-engine/simulation.ts). */
const LEND_PRICE_STALE_MS = 45 * 60 * 1000

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** One generator per wallet, so a wallet replays without the ones before it. */
const walletRng = (index: number) => mulberry32((SEED ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0)

type Persona = "conservative" | "normal" | "degen" | "whale" | "dust" | "chaos" | "pricedrop"
const PERSONAS: Persona[] = ["conservative", "normal", "degen", "whale", "dust", "chaos", "pricedrop"]
type Rng = () => number

function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)] ?? arr[0]!
}

function usd6(value: number): bigint {
  if (!Number.isFinite(value)) return 0n
  return BigInt(Math.trunc(value * 1_000_000))
}

const usd6ToNumber = (value: bigint) => Number(value) / 1e6
const wadToNumber = (value: bigint) => Number(value) / 1e18

function amountFor(rng: Rng, persona: Persona): number {
  switch (persona) {
    case "dust":
      return rng() * 0.01
    case "whale":
      return 1_000_000 + rng() * 50_000_000
    case "degen":
      return 1_000 + rng() * 250_000
    case "conservative":
      return rng() * 500
    case "chaos":
      return pick(rng, [
        () => -(rng() * 1e9),
        () => 0,
        () => Number.POSITIVE_INFINITY,
        () => Number.NaN,
        () => rng() * 1e15,
        () => rng() * 100,
      ])()
    default:
      return rng() * 25_000
  }
}

function multiplierFor(rng: Rng, persona: Persona): number {
  switch (persona) {
    case "conservative":
      return 1.1 + rng() * 0.9
    case "degen":
      return 5 + rng() * 20
    case "chaos":
      return pick(rng, [Number.NaN, Number.POSITIVE_INFINITY, -3, 0, 1, 1_000, 2 + rng() * 6])
    default:
      return 1.5 + rng() * 4
  }
}

// Plain domain rejections throw `Error`; engine bugs surface as TypeError / RangeError (undefined access,
// NaN -> BigInt, ...).
function isCrash(err: unknown): boolean {
  if (err instanceof TypeError || err instanceof RangeError) return true
  const message = err instanceof Error ? err.message : String(err)
  return /cannot read|undefined is not|is not a function|reading '|of undefined|of null/i.test(message)
}

function hasNonFinite(value: unknown, seen = new Set<unknown>()): boolean {
  if (typeof value === "number") return !Number.isFinite(value)
  if (typeof value !== "object" || value === null || seen.has(value)) return false
  seen.add(value)
  for (const entry of Object.values(value as Record<string, unknown>)) {
    if (hasNonFinite(entry, seen)) return true
  }
  return false
}

const errorText = (err: unknown) => (err instanceof Error ? `${err.name}: ${err.message}` : String(err))

// --------------------------------------------------------------------------
// Report
// --------------------------------------------------------------------------
type EngineName = "borrow" | "lend" | "multiply" | "rewards" | "liquidation"
type Break = { gate: string; engine: EngineName; persona: Persona; wallet: number; walletId: string; step: string; message: string }

const tally = () => ({ ok: 0, rejected: 0, crash: 0 })
const report = {
  users: USERS,
  actionsPerUser: ACTIONS_PER_USER,
  seed: SEED,
  totalActions: 0,
  durationMs: 0,
  byEngine: { borrow: tally(), lend: tally(), multiply: tally(), rewards: tally() },
  liquidation: {
    wallets: 0,
    borrowMarketsSeeded: 0,
    loopsSeeded: 0,
    engineLiquidations: 0,
    engineBadDebtLeft: 0,
    passBorrowLiquidated: 0,
    passLoopsLiquidated: 0,
    passClosed: 0,
    healthyLeftAlone: 0,
  },
  /** Malformed (NaN/Infinity) input the engines persisted instead of rejecting: robustness gaps, not gated. */
  malformedInputFindings: { nonFinitePersisted: 0, invariantViolations: 0 },
  breaks: [] as Break[],
  breakCounts: {} as Record<string, number>,
}

function recordBreak(entry: Break) {
  report.breakCounts[entry.gate] = (report.breakCounts[entry.gate] ?? 0) + 1
  if (report.breaks.length < 300) report.breaks.push(entry)
}

// --------------------------------------------------------------------------
// Engine helpers
// --------------------------------------------------------------------------
function totalBorrowDebtShares(state: BorrowSystemState, walletId: string): bigint {
  return (state.accounts[walletId]?.debtPositions ?? []).reduce((sum, p) => sum + p.debtSharesUsd6, 0n)
}

const BORROW_KINDS = ["borrow", "supplyCollateral", "repay", "removeCollateral", "claim", "liquidate"] as const
const PRICEDROP_BORROW_KINDS = ["borrow", "borrow", "borrow", "supplyCollateral", "supplyCollateral", "repay", "liquidate"] as const

/** What a Borrow action can touch: the wallet's account, every market and asset snapshot, the ledger length. */
function borrowFingerprint(state: BorrowSystemState, walletId: string): string {
  const markets: Record<string, unknown> = {}
  for (const [id, market] of Object.entries(state.markets)) markets[id] = market.snapshot
  const assets: Record<string, unknown> = {}
  for (const [id, asset] of Object.entries(state.assets)) assets[id] = asset.snapshot
  return JSON.stringify(
    { now: state.now, account: state.accounts[walletId], markets, assets, transactions: state.transactions.length },
    (_key, value) => (typeof value === "bigint" ? `${value}n` : value),
  )
}

function borrowMarketChoices(state: BorrowSystemState) {
  return Object.values(state.markets)
    .map((market) => ({
      marketId: market.id,
      assetIds: market.relations.supportedBorrowAssetIds.filter((id) => id && state.assets[id]),
    }))
    .filter((entry) => entry.assetIds.length > 0)
}

function findLendPosition(state: LendSystemState, walletId: string, marketId: string) {
  return Object.values(state.positions).find(
    (p) => p.walletId === walletId && p.marketId === marketId && p.status === "active",
  )
}

const REWARD_EVENT_TYPES: RewardActivityType[] = [
  "wallet_connected",
  "profile_completed",
  "market_favorited",
  "simulation_created",
  "lend_deposited",
  "lend_withdrawn",
  "borrow_opened",
  "borrow_repaid",
  "borrow_position_healthy",
  "curve_lp_used",
  "uniswap_v4_lp_used",
  "multiply_opened",
  "multiply_deleveraged",
  "multiply_safe_period_completed",
  "referral_link_created",
  "referral_connected",
  "referral_activated",
  "referral_funded",
  "education_completed",
  "sandbox_tour_completed",
  "daily_checkin",
]
const REWARD_PRODUCTS: RewardProduct[] = ["borrow", "lend", "multiply", "profile", "referral", "rewards", "education"]

// --------------------------------------------------------------------------
// Sandbox liquidation pass on an in-memory database seeded from the engine state
// --------------------------------------------------------------------------
const INDEXES: IndexMap = {}
for (const [table, definition] of Object.entries(schema.tables)) {
  INDEXES[table] = (definition as { indexes: Record<string, string[]> }).indexes
}

type SeededBorrow = {
  kind: "borrow"
  positionId: string
  marketId: string
  priceUsd: number
  lt: number
  healthBefore: number
  engineHealth: number
}
type SeededLoop = { kind: "loop"; positionId: string; marketId: string; priceUsd: number; lt: number; healthBefore: number; engineHealth: number }

/** The pool's own collateral factor (%), as the ledger's markets row lists it: the engine's borrowing power is its Max LTV, below it. */
function poolFactorPct(marketId: string, engineFactorWad: bigint): number {
  return BORROW_POOL_CATALOG.find((pool) => pool.id === marketId)?.ltv ?? wadToNumber(engineFactorWad) * 100
}

function seedPassDatabase(
  wallet: string,
  borrow: BorrowSystemState,
  multiply: MultiplySystemState,
  loopPrices: Record<string, number>,
  now: number,
) {
  const db = new MemoryDatabase(INDEXES)
  const seeded: Array<SeededBorrow | SeededLoop> = []
  const quote = (symbol: string, priceUsd: number) => ({
    symbol: symbol.toLowerCase(),
    priceUsd,
    source: "stress",
    status: "fresh" as const,
    confidence: 1,
    updatedAt: now,
  })

  const account = borrow.accounts[wallet]!
  for (const collateral of account.collateralPositions) {
    if (!collateral.collateralEnabled) continue
    const market = borrow.markets[collateral.marketId]
    if (!market) continue
    const debts = account.debtPositions.filter((debt) => debt.marketId === collateral.marketId)
    const tokens = sharesToAssets(collateral.collateralShares, market.snapshot.supplyIndexRay)
    const debtUsd6 = debts.reduce((sum, debt) => sum + sharesToAssets(debt.debtSharesUsd6, debt.debtIndexRay), 0n)
    if (tokens <= 0n || debtUsd6 <= 0n) continue
    const priceUsd = usd6ToNumber(market.snapshot.lpTokenPriceUsd6)
    const maxLtvPct = poolFactorPct(market.id, market.riskConfig.collateralFactorWad)
    const lt = liquidationThresholdPctFromMaxLtvPct(maxLtvPct) / 100
    const collateralUsd = (Number(tokens) / 1e18) * priceUsd
    const collateralUsd6 = currentCollateralValueUsd6(collateral, market)
    db.insertRaw("markets", {
      scope: "pool",
      slug: market.id,
      symbol: market.display.lpSymbol,
      name: market.display.name,
      chainId: 1,
      createdAt: 0,
      maxLtvPct,
      priceUsd,
      constituents: market.display.visuals.map((visual) => ({ symbol: visual.symbol, weight: 0.5 })),
    })
    const positionId = db.insertRaw("positions", {
      wallet,
      product: "borrow",
      marketSlug: market.id,
      status: "open",
      collateralValueUsd6: String(collateralUsd6),
      debtValueUsd6: String(debtUsd6),
      openedAt: START_AT,
      lastUpdatedAt: now,
      revision: 1,
    })
    db.insertRaw("positionCollateral", {
      wallet,
      positionId,
      marketSlug: market.id,
      collateralShares: String(tokens),
      principalTokenAmount: String(collateral.principalTokenAmount),
      collateralEnabled: true,
      collateralValueUsd6: String(collateralUsd6),
      updatedAt: now,
    })
    for (const debt of debts) {
      db.insertRaw("positionDebt", {
        wallet,
        positionId,
        assetId: debt.assetId,
        baseAssetId: debt.baseAssetId,
        marketSlug: market.id,
        debtSharesUsd6: String(debt.debtSharesUsd6),
        debtIndexRay: String(debt.debtIndexRay),
        borrowRateWad: String(debt.borrowRateWad),
        principalBorrowedUsd6: String(debt.principalBorrowedUsd6),
        updatedAt: now,
      })
    }
    db.insertRaw("walletBorrowBalances", {
      wallet,
      marketId: market.id,
      poolId: market.id,
      symbol: market.display.lpSymbol,
      amount: Number(tokens) / 1e18,
      valueUsd: collateralUsd,
      state: "collateral",
      updatedAt: now,
    })
    const debtUsd = usd6ToNumber(debtUsd6)
    db.insertRaw("walletBorrowBalances", {
      wallet,
      marketId: market.id,
      assetId: debts[0]!.baseAssetId,
      symbol: debts[0]!.baseAssetId.toUpperCase(),
      amount: debtUsd,
      valueUsd: debtUsd,
      state: "debt",
      updatedAt: now,
    })
    const engineMetrics = calculateScopedCreditMetrics(borrow, wallet, { marketId: market.id })
    seeded.push({
      kind: "borrow",
      positionId: String(positionId),
      marketId: market.id,
      priceUsd,
      lt,
      healthBefore: (collateralUsd * lt) / debtUsd,
      engineHealth: wadToNumber(engineMetrics.healthFactorWad),
    })
  }

  const quoted = new Set<string>()
  for (const position of Object.values(multiply.positions)) {
    if (position.walletId !== wallet || !(position.debtValueUsd > 0) || !(position.collateralAmount > 0)) continue
    const catalog = getMultiplyMarketById(position.marketId)
    const market = multiply.markets[position.marketId]
    const symbol = catalog?.collateralAsset.symbol.toLowerCase()
    const priceUsd = symbol ? loopPrices[symbol] : undefined
    if (!catalog || !market || !symbol || priceUsd == null) continue
    if (!quoted.has(symbol)) {
      quoted.add(symbol)
      db.insertRaw("tokenPrices", quote(symbol, priceUsd))
    }
    db.insertRaw("markets", {
      scope: "multiply",
      slug: position.marketId,
      symbol: catalog.collateralAsset.symbol,
      name: position.marketId,
      chainId: 1,
      category: market.risk.riskTier === "low" ? "stable" : "crypto",
      createdAt: 0,
      priceUsd,
    })
    const positionId = db.insertRaw("positions", {
      wallet,
      product: "multiply",
      marketSlug: position.marketId,
      status: "open",
      collateralAmount: position.collateralAmount,
      collateralValueUsd: position.collateralValueUsd,
      debtValueUsd: position.debtValueUsd,
      multiplier: position.multiplier,
      openedAt: position.openedAt,
      lastUpdatedAt: position.lastUpdatedAt,
      revision: 1,
    })
    for (const state of ["position", "collateral"]) {
      db.insertRaw("walletMultiplyBalances", {
        wallet,
        marketId: position.marketId,
        assetId: catalog.collateralAsset.symbol.toLowerCase(),
        symbol: catalog.collateralAsset.symbol,
        amount: position.collateralAmount,
        valueUsd: position.collateralValueUsd,
        state,
        updatedAt: now,
      })
    }
    db.insertRaw("walletMultiplyBalances", {
      wallet,
      marketId: position.marketId,
      assetId: catalog.borrowAsset.symbol.toLowerCase(),
      symbol: catalog.borrowAsset.symbol,
      amount: position.debtValueUsd,
      valueUsd: position.debtValueUsd,
      state: "debt",
      updatedAt: now,
    })
    const lt = catalog.risk.liquidationThreshold
    const engineView = revalueMultiplyPosition(position, market, priceUsd)
    seeded.push({
      kind: "loop",
      positionId: String(positionId),
      marketId: position.marketId,
      priceUsd,
      lt,
      healthBefore: (position.collateralAmount * priceUsd * lt) / position.debtValueUsd,
      engineHealth: engineView.healthFactor === "infinity" ? Number.POSITIVE_INFINITY : engineView.healthFactor,
    })
  }
  return { db, seeded }
}

type Row = Record<string, unknown> & { _id: unknown }
const rows = (db: MemoryDatabase, table: string) => (db.dumpTables([table]).tables[table] ?? []) as Row[]
const PASS_TABLES = ["positions", "positionCollateral", "positionDebt", "walletBorrowBalances", "walletMultiplyBalances"]
const HEALTH_EPSILON = 1e-9

/** Health after the pass, read off the rows the pass left: null when no debt is left. */
function healthAfter(db: MemoryDatabase, entry: SeededBorrow | SeededLoop): { health: number | null; negativeDebt: boolean; status: string } {
  const position = rows(db, "positions").find((row) => String(row._id) === entry.positionId)!
  if (entry.kind === "loop") {
    const debt = Number(position.debtValueUsd)
    const amount = Number(position.collateralAmount)
    return {
      health: debt > 0 ? (amount * entry.priceUsd * entry.lt) / debt : null,
      negativeDebt: debt < 0 || amount < 0,
      status: String(position.status),
    }
  }
  const legs = rows(db, "positionCollateral").filter((row) => String(row.positionId) === entry.positionId)
  const debts = rows(db, "positionDebt").filter((row) => String(row.positionId) === entry.positionId)
  const tokens = legs.reduce((sum, leg) => sum + Number(leg.collateralShares) / 1e18, 0)
  const negativeDebt =
    debts.some((debt) => BigInt(String(debt.debtSharesUsd6)) < 0n || BigInt(String(debt.principalBorrowedUsd6)) < 0n) ||
    legs.some((leg) => BigInt(String(leg.collateralShares)) < 0n)
  const debtUsd = debts.reduce(
    (sum, debt) => sum + (Number(debt.debtSharesUsd6) * Number(debt.debtIndexRay)) / 1e33,
    0,
  )
  return {
    health: debtUsd > 0 ? (tokens * entry.priceUsd * entry.lt) / debtUsd : null,
    negativeDebt,
    status: String(position.status),
  }
}

// --------------------------------------------------------------------------
// The run
// --------------------------------------------------------------------------
describe("full-app engine stress", () => {
  it(
    `drives ${ONLY_WALLET != null ? `wallet ${ONLY_WALLET}` : `${USERS} wallets`} through Borrow, Earn, Loop, Rewards and liquidations`,
    { timeout: Math.max(300_000, USERS * ACTIONS_PER_USER * 3) },
    async () => {
      const startedAt = Date.now()
      const lendMarketIds = Object.keys(buildMockLendSystemState("probe").markets)
      const multiplyMarketIds = Object.keys(buildMockMultiplySystemState("probe").markets)
      const rewardTasks = buildDefaultRewardsCatalog(START_AT)

      const first = ONLY_WALLET ?? 0
      const last = ONLY_WALLET != null ? ONLY_WALLET + 1 : USERS
      for (let u = first; u < last; u += 1) {
        const rng = walletRng(u)
        const persona = PERSONAS[u % PERSONAS.length]!
        const walletId = `w-${persona}-${u}`
        const fail = (gate: string, engine: EngineName, step: string, message: string) =>
          recordBreak({ gate, engine, persona, wallet: u, walletId, step, message })

        let borrow = buildMockBorrowSystemState(walletId)
        let lend = buildMockLendSystemState(walletId)
        let multiply = buildMockMultiplySystemState(walletId)
        let rewards: RewardsEngineState = { events: [], claims: [] }
        let now = START_AT
        const bMarkets = borrowMarketChoices(borrow)
        const engines =
          persona === "pricedrop"
            ? (["borrow", "borrow", "multiply", "multiply", "lend", "rewards"] as const)
            : (["borrow", "lend", "multiply", "rewards"] as const)

        for (let a = 0; a < ACTIONS_PER_USER; a += 1) {
          now += 1 + Math.floor(rng() * 3_600_000)
          report.totalActions += 1
          const engine = pick(rng, engines)
          const step = `action ${a}`

          // ============================= BORROW ========================
          if (engine === "borrow") {
            const kind = pick(rng, persona === "pricedrop" ? PRICEDROP_BORROW_KINDS : BORROW_KINDS)
            const account = borrow.accounts[walletId]!
            // The price-drop persona borrows where it has pledged, and pledges LP it holds.
            const pledged = bMarkets.filter((m) => account.collateralPositions.some((p) => p.marketId === m.marketId))
            const held = bMarkets.filter((m) => (account.walletLpBalancesUsd6[m.marketId] ?? 0n) > 0n)
            const pool =
              persona !== "pricedrop" ? bMarkets : kind === "borrow" && pledged.length > 0 ? pledged : kind === "supplyCollateral" && held.length > 0 ? held : bMarkets
            const choice = pool.length > 0 ? pick(rng, pool) : null
            let action: BorrowAction | null = null

            if (kind === "borrow" && choice) {
              let amount = usd6(amountFor(rng, persona))
              if (persona === "pricedrop") {
                // Near the limit: what a price drop pushes under health 1.
                const credit = calculateScopedCreditMetrics(borrow, walletId, { marketId: choice.marketId })
                amount = (credit.availableCreditUsd6 * BigInt(Math.floor(850 + rng() * 149))) / 1000n
              }
              action = { type: "borrow", walletId, marketId: choice.marketId, assetId: pick(rng, choice.assetIds), amountUsd6: amount, at: now }
            } else if (kind === "supplyCollateral" && choice) {
              const lp = account.walletLpBalancesUsd6[choice.marketId] ?? 0n
              const amount =
                persona === "pricedrop" && lp > 0n ? (lp * BigInt(Math.floor(1 + rng() * 999))) / 1000n : usd6(amountFor(rng, persona))
              action = { type: "supplyCollateral", walletId, marketId: choice.marketId, amountUsd6: amount, at: now }
            } else if (kind === "repay" && account.debtPositions.length > 0) {
              action = { type: "repay", walletId, debtPositionId: pick(rng, account.debtPositions).id, amountUsd6: usd6(amountFor(rng, persona)), at: now }
            } else if (kind === "removeCollateral" && account.collateralPositions.length > 0) {
              action = { type: "removeCollateral", walletId, positionId: pick(rng, account.collateralPositions).id, percentBps: Math.floor(rng() * 12_000), at: now }
            } else if (kind === "claim" && account.rewardPositions.length > 0) {
              const rp = pick(rng, account.rewardPositions)
              action = { type: "claim", walletId, rewardPositionIds: [rp.id], amountUsd6: rp.claimableUsd6, at: now }
            } else if (kind === "liquidate" && account.collateralPositions.length > 0) {
              // Prices have not moved: a liquidation of a position at health 1 or above must be refused.
              const position = pick(rng, account.collateralPositions)
              action = { type: "liquidate", walletId, positionId: position.id, repayAmountUsd6: usd6(Math.abs(amountFor(rng, persona))) + 1n, at: now }
            }
            if (!action) continue

            const before = borrowFingerprint(borrow, walletId)
            const debtBefore = totalBorrowDebtShares(borrow, walletId)
            const walletBefore = account.walletBalanceUsd6
            const scope =
              action.type === "liquidate"
                ? account.collateralPositions.find((p) => p.id === (action as { positionId: string }).positionId)?.marketId
                : undefined
            const healthBeforeWad = scope ? calculateScopedCreditMetrics(borrow, walletId, { marketId: scope }) : null
            try {
              const next = evaluateBorrowAction(borrow, action, "commit")
              report.byEngine.borrow.ok += 1
              if (borrowFingerprint(borrow, walletId) !== before) {
                fail("borrow input state mutated by a committed action", "borrow", `${step} ${action.type}`, "the previous state object changed")
              }
              borrow = next
              try {
                assertBorrowSystemInvariants(borrow)
              } catch (err) {
                fail("borrow invariant", "borrow", `${step} ${action.type}`, errorText(err))
              }
              const debtAfter = totalBorrowDebtShares(borrow, walletId)
              const walletAfter = borrow.accounts[walletId]!.walletBalanceUsd6
              if (action.type === "borrow" && debtAfter > debtBefore && walletAfter <= walletBefore) {
                fail("borrow not credited to wallet", "borrow", step, `debt +${debtAfter - debtBefore}, wallet ${walletBefore}->${walletAfter}`)
              }
              if (action.type === "repay" && debtAfter < debtBefore && walletAfter >= walletBefore) {
                fail("repay not debited from wallet", "borrow", step, `debt -${debtBefore - debtAfter}, wallet ${walletBefore}->${walletAfter}`)
              }
              if (action.type === "liquidate" && healthBeforeWad && healthBeforeWad.totalBorrowedUsd6 > 0n && healthBeforeWad.healthFactorWad >= WAD) {
                fail("healthy borrow liquidated", "borrow", step, `health ${wadToNumber(healthBeforeWad.healthFactorWad)}`)
              }
            } catch (err) {
              if (isCrash(err)) {
                report.byEngine.borrow.crash += 1
                fail("borrow crash", "borrow", `${step} ${action.type}`, errorText(err))
              } else {
                report.byEngine.borrow.rejected += 1
              }
              if (borrowFingerprint(borrow, walletId) !== before) {
                fail("borrow state changed by a rejected action", "borrow", `${step} ${action.type}`, errorText(err))
              }
            }
            continue
          }

          // ============================== LEND =========================
          if (engine === "lend") {
            const marketId = pick(rng, lendMarketIds)
            const kind = pick(rng, ["deposit", "deposit", "withdraw", "claim"] as const)
            // The app refreshes oracle prices; one action in twenty runs on a price left stale, which must be refused.
            const stalePrice = rng() < 0.05
            if (!stalePrice) lend = { ...lend, markets: { ...lend.markets, [marketId]: { ...lend.markets[marketId]!, priceUpdatedAt: now } } }
            const existing = findLendPosition(lend, walletId, marketId)
            let action: LendAction
            if (kind === "withdraw" && existing) {
              const amount = rng() < 0.2 ? existing.currentSuppliedAmount : amountFor(rng, persona)
              action = { type: "withdraw", walletId, marketId, positionId: existing.positionId, withdrawAmount: amount, at: now }
            } else if (kind === "claim") {
              action = { type: "claim", walletId, at: now }
            } else {
              const amount = amountFor(rng, persona)
              action = { type: "deposit", walletId, marketId, depositAmount: amount, walletBalance: Math.abs(amount) + 1, at: now }
            }
            const inputAmount = action.type === "deposit" ? action.depositAmount : action.type === "withdraw" ? action.withdrawAmount : 0
            const inputFinite = Number.isFinite(inputAmount)
            const suppliedBefore = existing?.currentSuppliedAmount ?? 0
            const walletBefore = lend.walletBalances[walletId]?.[marketId] ?? 0
            try {
              const next = applyLendAction(lend, action, { positionId: `${walletId}:${marketId}:${a}`, transactionId: `tx-${walletId}-${a}` })
              const changed = next !== lend
              lend = next
              if (changed) report.byEngine.lend.ok += 1
              else report.byEngine.lend.rejected += 1
              if (changed && stalePrice && action.type !== "claim" && now - lend.markets[marketId]!.priceUpdatedAt > LEND_PRICE_STALE_MS) {
                fail("lend accepted a stale price", "lend", `${step} ${action.type}`, `price ${now - lend.markets[marketId]!.priceUpdatedAt} ms old`)
              }
              try {
                assertLendSystemInvariants(lend)
              } catch (err) {
                if (inputFinite) fail("lend invariant", "lend", `${step} ${action.type}`, errorText(err))
                else report.malformedInputFindings.invariantViolations += 1
              }
              if (hasNonFinite(findLendPosition(lend, walletId, marketId)) || hasNonFinite(lend.markets[marketId])) {
                if (inputFinite) fail("lend non-finite from finite input", "lend", `${step} ${action.type}`, `amount ${inputAmount}`)
                else report.malformedInputFindings.nonFinitePersisted += 1
              }
              if (changed && action.type !== "claim") {
                const tx = lend.transactions.at(-1)!
                const walletAfter = lend.walletBalances[walletId]?.[marketId] ?? 0
                if (action.type === "withdraw") {
                  // The position accrues between actions: allow a year of interest at 100% on what was supplied.
                  if (tx.amount > suppliedBefore * 2 + 1e-6) {
                    fail("lend withdraw exceeded supplied", "lend", step, `withdrew ${tx.amount} of ${suppliedBefore}`)
                  }
                  if (Math.abs(walletAfter - walletBefore - tx.amount) > 1e-6 * Math.max(1, tx.amount)) {
                    fail("lend withdraw not credited to wallet", "lend", step, `wallet ${walletBefore}->${walletAfter}, withdrew ${tx.amount}`)
                  }
                } else if (walletBefore >= tx.amount && Math.abs(walletBefore - walletAfter - tx.amount) > 1e-6 * Math.max(1, tx.amount)) {
                  fail("lend deposit not debited from wallet", "lend", step, `wallet ${walletBefore}->${walletAfter}, deposited ${tx.amount}`)
                }
              }
            } catch (err) {
              if (isCrash(err)) {
                report.byEngine.lend.crash += 1
                fail("lend crash", "lend", `${step} ${action.type}`, errorText(err))
              } else report.byEngine.lend.rejected += 1
            }
            continue
          }

          // ============================ MULTIPLY =======================
          if (engine === "multiply") {
            const marketId = pick(rng, multiplyMarketIds)
            const market = multiply.markets[marketId]!
            const positionId = `${walletId}:${marketId}`
            const position = multiply.positions[positionId]
            const kind = position ? pick(rng, ["multiply", "deleverage", "close", "releverage"] as const) : "multiply"
            let action: MultiplyAction
            if (kind === "deleverage") {
              action = { type: "deleverage", walletId, positionId, targetMultiplier: multiplierFor(rng, persona), at: now }
            } else if (kind === "close") {
              action = { type: "close", walletId, positionId, at: now }
            } else if (kind === "releverage" && position) {
              action = {
                type: "multiply",
                walletId,
                marketId,
                releverage: true,
                collateralAmount: position.collateralAmount / position.multiplier,
                selectedMultiplier: position.multiplier + rng() * 2,
                ...(rng() < 0.5 ? { addCollateralAmount: amountFor(rng, persona) / 1000 } : {}),
                at: now,
              }
            } else {
              const selectedMultiplier =
                persona === "pricedrop" ? market.risk.publicMaxMultiplier * (0.85 + rng() * 0.15) : multiplierFor(rng, persona)
              action = { type: "multiply", walletId, marketId, collateralAmount: amountFor(rng, persona) / 1000, selectedMultiplier, at: now }
            }
            const inputFinite =
              action.type === "deleverage"
                ? Number.isFinite(action.targetMultiplier)
                : action.type === "close"
                  ? true
                  : Number.isFinite(action.collateralAmount) &&
                    Number.isFinite(action.selectedMultiplier) &&
                    (action.addCollateralAmount == null || Number.isFinite(action.addCollateralAmount))
            const walletBefore = multiply.walletBalancesUsd[walletId]?.[marketId] ?? 0
            try {
              multiply = applyMultiplyAction(multiply, action)
              report.byEngine.multiply.ok += 1
              try {
                assertMultiplySystemInvariants(multiply)
              } catch (err) {
                if (inputFinite) fail("loop invariant", "multiply", `${step} ${kind}`, errorText(err))
                else report.malformedInputFindings.invariantViolations += 1
              }
              const after = multiply.positions[positionId]
              if (action.type === "close") {
                if (after) fail("loop left after close", "multiply", step, positionId)
                const walletAfter = multiply.walletBalancesUsd[walletId]?.[marketId] ?? 0
                if (walletAfter < walletBefore - 1e-9) fail("loop close took from wallet", "multiply", step, `${walletBefore}->${walletAfter}`)
              }
              if (after) {
                if (hasNonFinite(after) && after.healthFactor !== "infinity") {
                  if (inputFinite) fail("loop non-finite from finite input", "multiply", `${step} ${kind}`, JSON.stringify(after))
                  else report.malformedInputFindings.nonFinitePersisted += 1
                }
                if (after.collateralValueUsd - after.debtValueUsd < -1e-3) {
                  fail("loop negative equity", "multiply", `${step} ${kind}`, `collateral ${after.collateralValueUsd}, debt ${after.debtValueUsd}`)
                }
              }
            } catch (err) {
              if (isCrash(err)) {
                report.byEngine.multiply.crash += 1
                fail("loop crash", "multiply", `${step} ${kind}`, errorText(err))
              } else report.byEngine.multiply.rejected += 1
            }
            continue
          }

          // ============================= REWARDS =======================
          {
            const type = pick(rng, REWARD_EVENT_TYPES)
            const event: RewardActivityEvent = {
              id: `${walletId}:${type}:${a}:${Math.floor(rng() * 1e9)}`,
              wallet: walletId,
              product: pick(rng, REWARD_PRODUCTS),
              type,
              amountUsd: Math.abs(amountFor(rng, persona)),
              marketId: pick(rng, [...lendMarketIds, ...multiplyMarketIds, undefined]),
              referredWallet: `${walletId}-ref-${a}`,
              timestamp: now,
            }
            try {
              rewards = applyActivityEvent(rewards, event)
              if (rng() < 0.1) {
                // A replayed event (a second tab, a retried write) must not count twice.
                const again = applyActivityEvent(rewards, event)
                if (again.events.length !== rewards.events.length) fail("rewards duplicate event counted", "rewards", step, event.id)
              }
              report.byEngine.rewards.ok += 1
              const progress = evaluateAllTasksForUser({ tasks: rewardTasks, wallet: walletId, events: rewards.events, claims: rewards.claims, now, firstLoginAt: START_AT })
              for (const entry of progress) {
                if (entry.status !== "claimable" || rng() > 0.5) continue
                const task = rewardTasks.find((t) => t.id === entry.taskId)!
                const alreadyClaimed = rewards.claims.some((c) => c.wallet === walletId && c.taskId === entry.taskId)
                try {
                  const { claim, event: claimEvent } = buildClaimReward({ wallet: walletId, task, progress: entry, now })
                  if (alreadyClaimed) fail("rewards double claim", "rewards", step, entry.taskId)
                  if (claim.amount !== task.rewardAmount) fail("rewards claim amount mismatch", "rewards", step, `${claim.amount} vs ${task.rewardAmount}`)
                  rewards = applyActivityEvent({ ...rewards, claims: [...rewards.claims, claim] }, claimEvent)
                } catch (err) {
                  if (isCrash(err)) {
                    report.byEngine.rewards.crash += 1
                    fail("rewards crash", "rewards", `${step} claim`, errorText(err))
                  } else report.byEngine.rewards.rejected += 1
                }
              }
              // Every claimed task must read as claimed afterwards, never claimable again.
              if (rewards.claims.length > 0 && rng() < 0.05) {
                const reread = evaluateAllTasksForUser({ tasks: rewardTasks, wallet: walletId, events: rewards.events, claims: rewards.claims, now, firstLoginAt: START_AT })
                for (const claim of rewards.claims) {
                  if (reread.find((p) => p.taskId === claim.taskId)?.status === "claimable") {
                    fail("rewards claimed task claimable again", "rewards", step, claim.taskId)
                  }
                }
              }
            } catch (err) {
              if (isCrash(err)) {
                report.byEngine.rewards.crash += 1
                fail("rewards crash", "rewards", `${step} ${event.type}`, errorText(err))
              } else report.byEngine.rewards.rejected += 1
            }
          }
        }

        // ---- session codec round trips --------------------------------
        if (u % 7 === 0 || persona === "pricedrop") {
          try {
            const borrowText = serializeBorrowSystemState(borrow)
            if (serializeBorrowSystemState(deserializeBorrowSystemState(borrowText)) !== borrowText) {
              fail("borrow codec round trip", "borrow", "codec", "serialized state changed after a round trip")
            }
            const lendText = serializeLendSystemState(lend)
            if (serializeLendSystemState(deserializeLendSystemState(lendText)) !== lendText) {
              fail("lend codec round trip", "lend", "codec", "serialized state changed after a round trip")
            }
            const multiplyText = serializeMultiplySystemState(multiply)
            if (serializeMultiplySystemState(deserializeMultiplySystemState(multiplyText)) !== multiplyText) {
              fail("loop codec round trip", "multiply", "codec", "serialized state changed after a round trip")
            }
          } catch (err) {
            fail("codec round trip threw", "borrow", "codec", errorText(err))
          }
        }

        if (persona !== "pricedrop") continue

        // ---- price drop + liquidations ---------------------------------
        report.liquidation.wallets += 1
        // A severe crash closes most positions (collateral below the debt plus the bonus); a mild dip leaves partial
        // liquidations back at the target health.
        const severe = rng() < 0.4
        // Interest and LP fees accrue to the moment of the drop first, as the engine does before any action.
        const dropped = accrueBorrowSystemState(deserializeBorrowSystemState(serializeBorrowSystemState(borrow)), now)
        for (const market of Object.values(dropped.markets)) {
          const factor = severe ? 0.3 + rng() * 0.4 : 0.75 + rng() * 0.24
          market.snapshot.lpTokenPriceUsd6 = (market.snapshot.lpTokenPriceUsd6 * BigInt(Math.round(factor * 1e6))) / 1_000_000n
        }
        const loopPrices: Record<string, number> = {}
        // One price per collateral token: loops on the same token fall together, as one oracle row prices them.
        for (const position of Object.values(multiply.positions)) {
          const market = multiply.markets[position.marketId]!
          const symbol = market.collateralAsset.symbol.toLowerCase()
          loopPrices[symbol] ??= market.collateralAsset.priceUsd * (severe ? 0.4 + rng() * 0.4 : 0.9 + rng() * 0.1)
        }

        // Credit engine `liquidate`, per market under health 1: repay what brings it back to the target health.
        let engineState = dropped
        for (const collateral of dropped.accounts[walletId]!.collateralPositions) {
          const marketId = collateral.marketId
          const market = engineState.markets[marketId]!
          const metrics = calculateScopedCreditMetrics(engineState, walletId, { marketId })
          if (metrics.totalBorrowedUsd6 === 0n || metrics.healthFactorWad >= WAD) continue
          const step = `liquidate ${marketId}`
          let rounds = 0
          const trail: string[] = []
          // The engine liquidates one debt position per call: a market with several borrowed assets takes one call each.
          const maxRounds = engineState.accounts[walletId]!.debtPositions.filter((d) => d.marketId === marketId).length
          for (;;) {
            const current = calculateScopedCreditMetrics(engineState, walletId, { marketId })
            const account = engineState.accounts[walletId]!
            const position = account.collateralPositions.find((p) => p.marketId === marketId)
            const debt = account.debtPositions.find((d) => d.marketId === marketId)
            if (current.totalBorrowedUsd6 === 0n || current.healthFactorWad >= WAD || !position || !debt) break
            if (rounds >= maxRounds) {
              fail("engine liquidation does not converge", "liquidation", step, `health ${wadToNumber(current.healthFactorWad)} after ${rounds} rounds: ${trail.join("; ")}`)
              break
            }
            const maxLtvPct = poolFactorPct(market.id, market.riskConfig.collateralFactorWad)
            const plan = planLiquidation({
              collateralUsd: usd6ToNumber(current.poolCollateralValueUsd6),
              debtUsd: usd6ToNumber(current.totalBorrowedUsd6),
              liquidationThreshold: Number(current.liquidationValueUsd6) / Number(current.poolCollateralValueUsd6),
              targetHealthFactor: targetHealthFactorFromMaxLtvPct(maxLtvPct),
              // The credit engine seizes the repaid value with no bonus.
              bonus: 0,
            })
            const repay = plan ? usd6(plan.repayUsd) + 1n : current.totalBorrowedUsd6
            const debtSharesBefore = totalBorrowDebtShares(engineState, walletId)
            trail.push(
              `collateral ${usd6ToNumber(current.poolCollateralValueUsd6)} debt ${usd6ToNumber(current.totalBorrowedUsd6)} ` +
                `(${debt.id} ${usd6ToNumber(sharesToAssets(debt.debtSharesUsd6, debt.debtIndexRay))}) health ${wadToNumber(current.healthFactorWad)} repay ${usd6ToNumber(repay)}`,
            )
            try {
              engineState = evaluateBorrowAction(engineState, { type: "liquidate", walletId, positionId: position.id, debtPositionId: debt.id, repayAmountUsd6: repay, at: now })
              report.liquidation.engineLiquidations += 1
              rounds += 1
              assertBorrowSystemInvariants(engineState)
            } catch (err) {
              fail(isCrash(err) ? "engine liquidation crash" : "engine liquidation refused under health 1", "liquidation", step, errorText(err))
              break
            }
            const after = engineState.accounts[walletId]!
            if (after.debtPositions.some((d) => d.debtSharesUsd6 < 0n || d.principalBorrowedUsd6 < 0n)) {
              fail("engine liquidation negative debt", "liquidation", step, "a debt went below zero")
            }
            if (totalBorrowDebtShares(engineState, walletId) >= debtSharesBefore) {
              fail("engine liquidation repaid nothing", "liquidation", step, `repay ${repay}`)
            }
          }
          const final = calculateScopedCreditMetrics(engineState, walletId, { marketId })
          const collateralLeft = engineState.accounts[walletId]!.collateralPositions.some((p) => p.marketId === marketId)
          if (final.totalBorrowedUsd6 > 0n && !collateralLeft) {
            // The engine has no write-off: debt the collateral could not cover stays with no collateral behind it.
            report.liquidation.engineBadDebtLeft += 1
          } else if (final.totalBorrowedUsd6 > 0n && final.healthFactorWad < WAD) {
            fail("engine liquidation left health under 1", "liquidation", step, `health ${wadToNumber(final.healthFactorWad)}: ${trail.join("; ")}`)
          }
          if (collateralLeft) {
            const again = engineState.accounts[walletId]!.collateralPositions.find((p) => p.marketId === marketId)!
            try {
              evaluateBorrowAction(engineState, { type: "liquidate", walletId, positionId: again.id, repayAmountUsd6: 1_000_000n, at: now }, "dry-run")
              fail("engine liquidated twice", "liquidation", step, `second liquidation accepted at health ${wadToNumber(final.healthFactorWad)}`)
            } catch {
              // Refused: a position is liquidated once per drop.
            }
          }
        }

        // Sandbox liquidation pass on the same positions at the same dropped prices.
        const wallet = walletId.toLowerCase()
        const { db, seeded } = seedPassDatabase(wallet, dropped, multiply, loopPrices, now)
        report.liquidation.borrowMarketsSeeded += seeded.filter((s) => s.kind === "borrow").length
        report.liquidation.loopsSeeded += seeded.filter((s) => s.kind === "loop").length
        if (seeded.length === 0) continue
        const sandbox = new SandboxEngine(db, wallet)
        try {
          await sandbox.runMutation(LIQUIDATION_PASS_PATH, { wallet })
        } catch (err) {
          fail("liquidation pass threw", "liquidation", "pass", errorText(err))
          continue
        }
        const actions = rows(db, "liquidationActions")
        for (const entry of seeded) {
          const step = `pass ${entry.kind} ${entry.marketId}`
          const count = actions.filter((row) => String(row.positionId) === entry.positionId).length
          const unhealthy = entry.healthBefore < 1
          if (Math.abs(entry.engineHealth - entry.healthBefore) > 1e-6 * Math.max(1, entry.healthBefore)) {
            fail("engine and pass read different health", "liquidation", step, `engine ${entry.engineHealth}, pass ${entry.healthBefore}`)
          }
          if (unhealthy && count !== 1) fail("unhealthy position not liquidated once", "liquidation", step, `health ${entry.healthBefore}, ${count} liquidations`)
          if (!unhealthy && count !== 0) fail("healthy position liquidated", "liquidation", step, `health ${entry.healthBefore}`)
          if (!unhealthy) {
            report.liquidation.healthyLeftAlone += 1
            continue
          }
          if (entry.kind === "borrow") report.liquidation.passBorrowLiquidated += 1
          else report.liquidation.passLoopsLiquidated += 1
          const after = healthAfter(db, entry)
          if (after.negativeDebt) fail("pass left negative debt", "liquidation", step, "a debt or collateral row went below zero")
          if (after.status === "closed") report.liquidation.passClosed += 1
          else if (after.health != null && after.health < 1 - HEALTH_EPSILON) {
            fail("pass left health under 1", "liquidation", step, `health ${entry.healthBefore} -> ${after.health}`)
          }
        }
        const snapshot = JSON.stringify(db.dumpTables(PASS_TABLES).tables)
        try {
          const second = (await sandbox.runMutation(LIQUIDATION_PASS_PATH, { wallet })) as { liquidated: unknown[] }
          if (second.liquidated.length > 0 || JSON.stringify(db.dumpTables(PASS_TABLES).tables) !== snapshot) {
            fail("pass liquidated twice", "liquidation", "second pass", JSON.stringify(second.liquidated))
          }
          if (rows(db, "liquidationActions").length !== actions.length) {
            fail("pass liquidated twice", "liquidation", "second pass", "a second liquidation row was written")
          }
        } catch (err) {
          fail("liquidation pass threw", "liquidation", "second pass", errorText(err))
        }
      }

      report.durationMs = Date.now() - startedAt
      if (process.env.STRESS_REPORT) writeFileSync(process.env.STRESS_REPORT, JSON.stringify(report, null, 2))
      const summary = {
        users: ONLY_WALLET != null ? `wallet ${ONLY_WALLET}` : USERS,
        seed: SEED,
        totalActions: report.totalActions,
        durationMs: report.durationMs,
        byEngine: report.byEngine,
        liquidation: report.liquidation,
        malformedInputFindings: report.malformedInputFindings,
        breakCounts: report.breakCounts,
        firstBreaks: report.breaks.slice(0, 20).map((b) => `${b.gate} | STRESS_SEED=${SEED} STRESS_WALLET=${b.wallet} (${b.walletId}) ${b.step}: ${b.message}`),
      }
      process.stdout.write(`\nFULL-APP STRESS REPORT\n${JSON.stringify(summary, null, 2)}\n`)

      expect(report.totalActions).toBe((last - first) * ACTIONS_PER_USER)
      if (ONLY_WALLET == null) expect(report.liquidation.wallets).toBeGreaterThan(0)
      expect(report.breaks, report.breaks.slice(0, 20).map((b) => `${b.gate}: wallet ${b.wallet} ${b.step} ${b.message}`).join("\n")).toEqual([])
    },
  )
})
