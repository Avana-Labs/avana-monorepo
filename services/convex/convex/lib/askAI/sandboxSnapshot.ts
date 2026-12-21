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
  /**
   * "wallet": a connected wallet's positions on a chain, as its own tab reads them live (the same read the Portfolio
   * and Ask AI's side panel show), so an answer never disagrees with the panel beside it. Absent or "sandbox": the
   * Sandbox tab's simulated positions.
   */
  source: v.optional(v.union(v.literal("sandbox"), v.literal("wallet"))),
  /** The wallet's Umbrella stakes; absent from tabs before this field. */
  umbrella: v.optional(
    v.array(v.object({ symbol: v.string(), amount: v.number(), valueUsd: v.number(), inCooldown: v.optional(v.boolean()) })),
  ),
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
  /** What the tab had not finished reading when the question was sent ("loops", "wallet LPs"): unknown, not zero. */
  notReadYet: v.optional(v.array(v.string())),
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
      /** The account's market id: what an action card for this row opens on. */
      marketId: v.optional(v.string()),
      pair: v.string(),
      collateralUsd: v.number(),
      debtUsd: v.number(),
      availableUsd: v.number(),
      healthFactor: optionalNumber,
      debts: v.array(v.object({ symbol: v.string(), assetId: v.optional(v.string()), usd: v.number(), aprPct: optionalNumber })),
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
const wholeCents = (usd: number) => Math.floor(Math.round(usd * 1_000_000) / 10_000) / 100
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

function lowest(values: ReadonlyArray<number | undefined>): number | null {
  const known = values.filter((value): value is number => typeof value === "number")
  return known.length ? Math.min(...known) : null
}

export const WALLET_DATA_NOTE =
  "The connected wallet's live positions on Avana, read from the chain by the user's own app a moment ago: the same figures their Portfolio and the panel beside this chat show. Real, not simulated."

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
      ...(row.marketId ? { marketId: row.marketId } : {}),
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      availableUsd: cents(row.availableUsd),
      healthFactor: row.healthFactor ?? null,
      debts: row.debts.map((debt) => ({
        symbol: debt.symbol,
        ...(debt.assetId ? { assetId: debt.assetId } : {}),
        usd: cents(debt.usd),
        aprPct: debt.aprPct,
      })),
    })),
    loops: snapshot.loops.map((row) => ({
      pair: row.pair,
      collateralUsd: cents(row.collateralUsd),
      debtUsd: cents(row.debtUsd),
      debtSymbol: row.debtSymbol,
      leverage: row.leverage,
      healthFactor: row.healthFactor ?? null,
      ...(row.marketId ? { marketId: row.marketId } : {}),
    })),
  }
}

/** The LPs an answer lists by name; the totals count every one. */
export const PLEDGEABLE_ROWS = 20

/**
 * The wallet's unpledged LPs, largest first: what "which LPs can I pledge" lists and what "how much can I borrow if I
 * pledge it" answers from. Nothing is said when the tab did not send them, so an unknown is never read as none.
 */
export function pledgeableOf(snapshot: SandboxSnapshot) {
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
    unpledgedLpTotals: {
      count: lps.length,
      valueUsd: cents(sum(lps.map((row) => row.valueUsd))),
      canBorrowIfPledgedUsd: cents(sum(lps.map((row) => row.canBorrowUsd ?? 0))),
    },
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
    ) + loopsBesideBorrow(snapshot).reduce((sum, loop) => sum + loop.collateralUsd - loop.debtUsd, 0),
  )
  // The Portfolio hero's own net value, so Ask AI, the Portfolio and the header always show the same figure (S12).
  const net = cents(snapshot.netValueUsd)
  const staked = cents(sum((snapshot.umbrella ?? []).map((row) => row.valueUsd)))
  return {
    ...sandboxBase(snapshot),
    totals: {
      lendNetValueUsd: lend,
      borrowNetValueUsd: borrowNet,
      // Liquid is what the hero's net value holds beyond the other parts, so the parts add up to that net value
      // (toCentsTotals rebuilds the net from them).
      ...(staked > 0 ? { umbrellaNetValueUsd: staked } : {}),
      liquidNetValueUsd: cents(Math.max(0, net - lend - borrowNet - staked)),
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
      {
        symbol: row.pair,
        valueUsd: cents(row.collateralUsd),
        state: "collateral",
        venue: row.venue,
        ...(row.marketId ? { marketId: row.marketId } : {}),
      },
      ...row.debts.map((debt) => ({
        symbol: debt.symbol,
        valueUsd: cents(debt.usd),
        state: "debt",
        aprPct: debt.aprPct,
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

export function sandboxBorrowCapacity(snapshot: SandboxSnapshot) {
  return { ...sandboxBase(snapshot), capacity: borrowFigures(snapshot), ...positionsOf(snapshot), ...pledgeableOf(snapshot) }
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

const SHOCK_ALIASES: Record<string, string[]> = {
  eth: ["eth", "weth", "steth", "wsteth", "reth", "weeth", "cbeth"],
  btc: ["btc", "wbtc", "cbbtc", "tbtc", "lbtc"],
}

/** The tokens a pair label names: "Smart · USDC / WETH" → ["usdc", "weth"]. */
export function pairSymbols(pair: string): string[] {
  const label = pair.includes("·") ? pair.slice(pair.lastIndexOf("·") + 1) : pair
  return label
    .split(/[\/\-–]/)
    .map((part) => part.trim().split(/\s+/)[0]?.toLowerCase() ?? "")
    .filter((symbol) => /^[a-z0-9.]{2,12}$/.test(symbol))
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
export function stressedValueFactor(symbols: readonly string[], changes: ReadonlyArray<{ symbol: string; change: number }>): number {
  if (symbols.length === 0) return 1
  const moves = symbols.map((symbol) => Math.max(0.05, 1 + shockFor(symbol, changes)))
  if (moves.length === 1) return moves[0]!
  return Math.sqrt(moves[0]! * moves[1]!)
}

/**
 * The stress test: each of the wallet's borrow accounts and loops with the price changes applied to its collateral
 * (and to debt owed in a shocked token), giving the health factor before and after and how far the first token can
 * fall before liquidation. Runs on the same position read every other wallet answer uses.
 */
export function sandboxStress(snapshot: SandboxSnapshot, changes: ReadonlyArray<{ symbol: string; change: number }>) {
  const shocks = changes.slice(0, 8).map((c) => ({ symbol: c.symbol.toUpperCase(), changePct: Math.round(c.change * 10_000) / 100 }))
  const rows = [
    ...snapshot.borrow.map((row) => ({
      where: `${row.venue} · ${row.pair}`,
      pair: row.pair,
      collateralUsd: row.collateralUsd,
      debts: row.debts.map((d) => ({ symbol: d.symbol.toLowerCase(), usd: d.usd })),
      debtUsd: row.debtUsd,
      healthFactor: row.healthFactor,
    })),
    ...loopsBesideBorrow(snapshot).map((row) => ({
      where: row.pair,
      pair: row.pair,
      collateralUsd: row.collateralUsd,
      debts: [{ symbol: row.debtSymbol.toLowerCase(), usd: row.debtUsd }],
      debtUsd: row.debtUsd,
      healthFactor: row.healthFactor,
    })),
  ].filter((row) => row.collateralUsd > 0)
  const positions = rows.map((row) => {
    const symbols = pairSymbols(row.pair)
    const factor = stressedValueFactor(symbols, changes)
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
    if (before !== null && shocked && before > 1) {
      // Collateral must fall to 1/HF of today's value; a pair's value follows the square root of one token's price.
      const valueLeft = 1 / before
      const priceLeft = symbols.length === 1 ? valueLeft : valueLeft * valueLeft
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
    }
  })
  const withDebt = positions.filter((p) => p.healthFactorAfter !== null)
  return {
    ...sandboxBase(snapshot),
    stress: {
      shocks,
      method:
        "Estimate: a liquidity position follows the square root of its tokens' price moves (a full-range pool); a narrow range can lose a little more. Debt in a shocked token moves with it.",
      positions,
      lowestHealthFactorBefore: lowest(withDebt.map((p) => p.healthFactorBefore ?? undefined)),
      lowestHealthFactorAfter: lowest(withDebt.map((p) => p.healthFactorAfter ?? undefined)),
      anyLiquidated: positions.some((p) => p.liquidated),
      exposedCount: positions.filter((p) => p.exposed).length,
    },
  }
}

/** The price changes a stress question names: "What if ETH falls 20%?" → [{ symbol: "ETH", change: -0.2 }]. */
export function shocksFromPrompt(prompt: string): Array<{ symbol: string; change: number }> {
  const out: Array<{ symbol: string; change: number }> = []
  const text = prompt.replace(/,/g, " ")
  const down = "falls?|fell|drops?|dropped|crash(?:es|ed)?|dumps?|dumped|tanks?|tanked|declines?|declined|goes down|go down|is down|loses?|lost|down"
  const up = "rises?|rose|pumps?|pumped|gains?|gained|rall(?:y|ies|ied)|goes up|go up|is up|jumps?|jumped|up"
  const token = "([A-Za-z][A-Za-z0-9]{1,9})"
  const pct = "(\\d{1,3}(?:\\.\\d+)?)\\s*(?:%|percent)"
  const patterns: Array<[RegExp, 1 | -1]> = [
    [new RegExp(`\\b${token}\\s+(?:price\\s+)?(?:${down})\\s+(?:by\\s+|another\\s+)?${pct}`, "gi"), -1],
    [new RegExp(`\\b${token}\\s+(?:price\\s+)?(?:${up})\\s+(?:by\\s+)?${pct}`, "gi"), 1],
  ]
  for (const [pattern, sign] of patterns)
    for (const match of text.matchAll(pattern)) {
      const symbol = match[1]!.toUpperCase()
      const value = Number(match[2])
      if (!Number.isFinite(value) || value <= 0 || value > 95) continue
      if (["IF", "IT", "THE", "PRICE", "MARKET", "MARKETS", "EVERYTHING", "CRYPTO"].includes(symbol)) continue
      if (!out.some((s) => s.symbol === symbol)) out.push({ symbol, change: (sign * value) / 100 })
    }
  // "a 20% drop in ETH", "-20% ETH"
  if (out.length === 0) {
    const reversed = new RegExp(`(-)?${pct}\\s+(?:(?:${down}|${up})\\s+)?(?:in|on|for|of)?\\s*${token}\\b`, "i").exec(text)
    if (reversed) {
      const value = Number(reversed[2])
      const symbol = reversed[3]!.toUpperCase()
      const rising = new RegExp(`\\b(?:${up})\\b`, "i").test(text) && !new RegExp(`\\b(?:${down})\\b`, "i").test(text) && !reversed[1]
      if (Number.isFinite(value) && value > 0 && value <= 95 && !["IN", "ON", "FOR", "OF", "DROP", "FALL"].includes(symbol))
        out.push({ symbol, change: ((rising ? 1 : -1) * value) / 100 })
    }
  }
  return out.slice(0, 8)
}
