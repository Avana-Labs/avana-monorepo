// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs
import { v, type Infer } from "convex/values"

/**
 * Sandbox positions live only in the user's browser tab (the Sandbox engine runs there), so Ask AI cannot read them.
 * In Sandbox the tab sends a summary of what its Portfolio shows with each question; the wallet tools answer from it,
 * marked as simulated. These are the user's own practice figures, so they are trusted no further than that: bounded
 * here, shown back only to the same user, never mixed with on-chain data.
 */
const optionalNumber = v.optional(v.number())

export const sandboxSnapshotValidator = v.object({
  asOf: v.number(),
  netValueUsd: v.number(),
  walletUsd: v.number(),
  suppliedUsd: v.number(),
  borrowedUsd: v.number(),
  availableToBorrowUsd: v.number(),
  netApyPct: optionalNumber,
  lowestHealthFactor: optionalNumber,
  lowestHealthWhere: v.optional(v.string()),
  wallet: v.array(v.object({ symbol: v.string(), amount: v.number(), valueUsd: v.number() })),
  lend: v.array(v.object({ symbol: v.string(), amount: v.number(), valueUsd: v.number(), apyPct: optionalNumber })),
  borrow: v.array(
    v.object({
      venue: v.string(),
      pair: v.string(),
      collateralUsd: v.number(),
      debtUsd: v.number(),
      availableUsd: v.number(),
      healthFactor: optionalNumber,
      debts: v.array(v.object({ symbol: v.string(), usd: v.number(), aprPct: optionalNumber })),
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
  "Simulated Sandbox positions, as the user's Sandbox Portfolio shows them. Sandbox is Avana's practice mode: nothing here is on-chain or real money."

const SANDBOX_SIMULATION_UNAVAILABLE =
  "Borrow simulations and stress tests do not run on Sandbox positions in Ask AI yet. The Sandbox Borrow page shows the new health factor before you confirm."

const cents = (usd: number) => Math.round(usd * 100) / 100
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

function lowest(values: ReadonlyArray<number | undefined>): number | null {
  const known = values.filter((value): value is number => typeof value === "number")
  return known.length ? Math.min(...known) : null
}

function sandboxBase(snapshot: SandboxSnapshot) {
  return { simulated: true as const, dataSource: "sandbox" as const, note: SANDBOX_DATA_NOTE, asOf: snapshot.asOf }
}

/**
 * Capacity and risk figures as the Portfolio panel shows them (S6): every loan, the Borrow accounts' and the loops'
 * outside them, so "What is my health factor?" answers the panel's Health and Borrowed, never "no borrow positions".
 */
function borrowFigures(snapshot: SandboxSnapshot) {
  const collateralValueUsd = cents(
    sum(snapshot.borrow.map((row) => row.collateralUsd)) + sum(snapshot.loops.map((row) => row.collateralUsd)),
  )
  const totalBorrowedUsd = cents(
    Math.max(snapshot.borrowedUsd, sum(snapshot.borrow.map((row) => row.debtUsd)) + sum(snapshot.loops.map((row) => row.debtUsd))),
  )
  const availableBorrowCapacityUsd = cents(snapshot.availableToBorrowUsd)
  return {
    availableBorrowCapacityUsd,
    healthFactor:
      snapshot.lowestHealthFactor ??
      lowest([...snapshot.borrow.map((row) => row.healthFactor), ...snapshot.loops.map((row) => row.healthFactor)]),
    totalBorrowedUsd,
    borrowCapacityUsd: cents(totalBorrowedUsd + availableBorrowCapacityUsd),
    collateralValueUsd,
    currentLtv: collateralValueUsd > 0 ? totalBorrowedUsd / collateralValueUsd : 0,
  }
}

function positionsOf(snapshot: SandboxSnapshot) {
  return {
    borrowPositions: snapshot.borrow.map((row) => ({
      venue: row.venue,
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      availableUsd: cents(row.availableUsd),
      healthFactor: row.healthFactor ?? null,
      debts: row.debts.map((debt) => ({ symbol: debt.symbol, usd: cents(debt.usd), aprPct: debt.aprPct })),
    })),
    loops: snapshot.loops.map((row) => ({
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      debtSymbol: row.debtSymbol,
      leverage: row.leverage,
      healthFactor: row.healthFactor ?? null,
    })),
  }
}

/** The activity tool's answer in Sandbox: the tab's own Activity rows, as the Portfolio shows them. */
export function sandboxActivity(snapshot: SandboxSnapshot, limit = 10) {
  return { ...sandboxBase(snapshot), rows: (snapshot.activity ?? []).slice(0, Math.max(1, Math.min(limit, SANDBOX_SNAPSHOT_LIMITS.rows))) }
}

/** The portfolio tool's answer: the same totals and rows a wallet portfolio carries, so the same card shows it. */
export function sandboxPortfolio(snapshot: SandboxSnapshot) {
  const lend = cents(snapshot.suppliedUsd)
  // Borrow net value is collateral minus debt, from the rows themselves, so debt is never counted as value.
  const borrowNet = cents(
    snapshot.borrow.reduce(
      (sum, row) => sum + row.collateralUsd - row.debts.reduce((owed, debt) => owed + debt.usd, 0),
      0,
    ) + snapshot.loops.reduce((sum, loop) => sum + loop.collateralUsd - loop.debtUsd, 0),
  )
  // The Portfolio hero's own net value, so Ask AI, the Portfolio and the header always show the same figure (S12).
  const net = cents(snapshot.netValueUsd)
  return {
    ...sandboxBase(snapshot),
    totals: {
      lendNetValueUsd: lend,
      borrowNetValueUsd: borrowNet,
      // Liquid is what the hero's net value holds beyond Lend and Borrow, so the three parts add up to that net value
      // (toCentsTotals rebuilds the net from them).
      liquidNetValueUsd: cents(Math.max(0, net - lend - borrowNet)),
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
      apyPct: row.apyPct,
      state: "supplied",
    })),
    borrow: snapshot.borrow.flatMap((row) => [
      { symbol: row.pair, valueUsd: cents(row.collateralUsd), state: "collateral", venue: row.venue },
      ...row.debts.map((debt) => ({
        symbol: debt.symbol,
        valueUsd: cents(debt.usd),
        state: "debt",
        aprPct: debt.aprPct,
        venue: row.venue,
      })),
    ]),
    liquid: snapshot.wallet.map((row) => ({
      symbol: row.symbol,
      amount: row.amount,
      valueUsd: cents(row.valueUsd),
      state: "available",
    })),
    loops: positionsOf(snapshot).loops,
  }
}

export function sandboxBorrowCapacity(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), capacity: borrowFigures(snapshot), ...positionsOf(snapshot) }
}

export function sandboxPositionRisk(snapshot: SandboxSnapshot) {
  return {
    ...sandboxBase(snapshot),
    engine: { borrow: borrowFigures(snapshot) },
    lowestHealthFactor: snapshot.lowestHealthFactor ?? null,
    lowestHealthWhere: snapshot.lowestHealthWhere,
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
      lendNetApyPct: snapshot.netApyPct,
      borrowedUsd: cents(snapshot.borrowedUsd),
      lowestHealthFactor: snapshot.lowestHealthFactor ?? null,
    },
    lend: sandboxPortfolio(snapshot).lend,
  }
}

export function sandboxSimulationUnavailable(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), unavailable: true as const, message: SANDBOX_SIMULATION_UNAVAILABLE }
}
