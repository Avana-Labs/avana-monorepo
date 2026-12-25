/**
 * Liquidations in the Sandbox. A simulated liquidator, never the visitor's wallet, closes part or all of any Borrow
 * position or loop whose health factor is below 1.00, the way Aave V4 does on chain: it repays the debt that brings
 * the position back to its target health factor and takes that debt's worth of collateral plus the liquidation bonus.
 * When the collateral cannot cover that, it takes all of it and the debt left is written off as a deficit.
 *
 * Health is read as Portfolio, Loop and the alerts read it (wallet/notifications.ts `liveBorrowValues`,
 * `liveLoopHealthFactor`): pledged LP tokens or loop collateral at today's prices against the debt owed. The bonus is
 * the one paid near a health factor of 1.00: the market's max bonus x `LIQUIDATION_BONUS_FACTOR`, the low end of the
 * range its Risk Parameters list. The target is the market's own: a Borrow pool's from its max LTV, a loop's minimum
 * health factor.
 *
 * Each liquidation is written like any other action: a `liquidate` row in `transactions` (Activity, the receipt, the
 * notification feed and the product histories read it), a `liquidationActions` row with the collateral taken and the
 * bonus, a `walletEvents` liquidation, and the position, its legs and the wallet's product balances moved to what
 * remains. The pass runs after every change the runtime makes (sandbox-runtime/client.ts) and when a saved session is
 * restored (runtime/boot.ts); a healthy position is never touched, so running it again changes nothing.
 */

import { v } from "../values"
import { mutation, type MutationCtx } from "../_generated/server"
import type { Doc } from "../_generated/dataModel"
import { requireSandboxWallet } from "./auth"
import { appendPortfolioSnapshot, appendServerRiskSnapshot } from "./transactions"
import { numberToUsd6, ratioToWad } from "./transactionInvariants"
import { liveBorrowValues, liveLoopHealthFactor, loopOraclePriceUsd } from "../wallet/notifications"
import { getMultiplyMarketById } from "@sandbox/app/lib/multiply-system/catalog"
import {
  LIQUIDATION_BONUS_FACTOR,
  MAX_LIQUIDATION_BONUS_PCT,
  sandboxPoolMaxLiquidationBonusPct,
  STABLE_MAX_LIQUIDATION_BONUS_PCT,
  targetHealthFactorFromMaxLtvPct,
} from "@sandbox/app/lib/borrow-detail/risk-parameters"

/** The function path of the pass, as the runtime calls it. */
export const LIQUIDATION_PASS_PATH = "sandbox/liquidations:liquidateUnhealthy"

/** The simulated third party that liquidates Sandbox positions. */
export const SANDBOX_LIQUIDATOR = "sandbox-liquidator"

/** What is left below a cent is not kept: the same dust a full repay drops (`recordTransaction`). */
const DUST_USD = 0.01

/** Scale of the fixed-point share used to shrink 18-decimal and usd6 integer strings. */
const SHARE_SCALE = 1_000_000_000_000n

export type LiquidationPlan = {
  /** Debt the liquidator repays, USD. */
  repayUsd: number
  /** Collateral the liquidator takes, USD: the repaid debt plus the bonus. */
  seizeUsd: number
  /** The bonus on top of the repaid debt, USD: what the position loses to the liquidation. */
  bonusUsd: number
  /** Debt left once no collateral is left, USD: written off as a deficit. */
  deficitUsd: number
  /** The share of the collateral and of the debt that stays (0 when the position is closed). */
  collateralKept: number
  debtKept: number
  /** Health after the liquidation; null when no debt is left. */
  healthFactorAfter: number | null
  /** No collateral is left: the position closes. */
  closed: boolean
}

/**
 * Aave V4's liquidation of one account, in USD. Below a health factor of 1.00 the liquidator repays
 * (T x D - LT x C) / (T - LT x (1 + bonus)), the debt that leaves the account at the target health factor T, and takes
 * that x (1 + bonus) of collateral. Repaying the whole debt is the most it can do; when the collateral cannot cover
 * the debt plus the bonus, it takes all of it and the rest of the debt is a deficit. Null when the account is not
 * liquidatable (health 1.00 or above, no debt, no collateral).
 */
export function planLiquidation(input: {
  collateralUsd: number
  debtUsd: number
  liquidationThreshold: number
  targetHealthFactor: number
  bonus: number
}): LiquidationPlan | null {
  const { collateralUsd, debtUsd, liquidationThreshold: lt, targetHealthFactor: target, bonus } = input
  if (!(collateralUsd > 0) || !(debtUsd > 0) || !(lt > 0) || !Number.isFinite(bonus) || bonus < 0) return null
  if ((collateralUsd * lt) / debtUsd >= 1) return null
  const denominator = target - lt * (1 + bonus)
  let repayUsd = denominator > 0 ? (target * debtUsd - lt * collateralUsd) / denominator : debtUsd
  repayUsd = Math.min(debtUsd, Math.max(0, repayUsd))
  if (debtUsd - repayUsd < DUST_USD) repayUsd = debtUsd
  let seizeUsd = repayUsd * (1 + bonus)
  if (seizeUsd >= collateralUsd - DUST_USD) {
    seizeUsd = collateralUsd
    repayUsd = Math.min(debtUsd, collateralUsd / (1 + bonus))
  }
  const closed = seizeUsd >= collateralUsd
  const collateralLeft = closed ? 0 : collateralUsd - seizeUsd
  const debtLeft = closed || debtUsd - repayUsd < DUST_USD ? 0 : debtUsd - repayUsd
  return {
    repayUsd,
    seizeUsd,
    bonusUsd: seizeUsd - repayUsd,
    deficitUsd: closed ? Math.max(0, debtUsd - repayUsd) : 0,
    collateralKept: collateralLeft / collateralUsd,
    debtKept: debtLeft / debtUsd,
    healthFactorAfter: debtLeft > 0 ? (collateralLeft * lt) / debtLeft : null,
    closed,
  }
}

/** An integer string (18-decimal tokens, usd6) times the share kept. */
function keepShare(value: string | undefined, kept: number): string | undefined {
  if (value === undefined) return undefined
  if (kept >= 1) return value
  if (!(kept > 0)) return "0"
  return ((BigInt(value) * BigInt(Math.round(kept * Number(SHARE_SCALE)))) / SHARE_SCALE).toString()
}

type Recorded = { product: "borrow" | "multiply"; marketSlug: string }

/** The row both parties and the market read back: who liquidated what, for how much, and the bonus paid. */
async function recordLiquidation(
  ctx: MutationCtx,
  args: {
    wallet: string
    product: "borrow" | "multiply"
    position: Doc<"positions">
    intentId: string
    plan: LiquidationPlan
    healthFactorBefore: number
    bonus: number
    assetId?: string
    debtPositionId?: string
    marketScope: "pool" | "multiply"
    multiplierBefore?: number
    multiplierAfter?: number
    now: number
  },
) {
  const { wallet, product, position, plan, now } = args
  const hash = `sim-${product}-liquidate-${String(position._id).replace(/\W/g, "").slice(-8)}-${now.toString(36)}`
  const repaidUsd6 = numberToUsd6(plan.repayUsd)
  const healthFactorWadBefore = ratioToWad(args.healthFactorBefore)
  const healthFactorWadAfter = ratioToWad(plan.healthFactorAfter)
  await ctx.db.insert("transactions", {
    wallet,
    intentId: args.intentId,
    product,
    kind: "liquidate",
    status: "success",
    marketSlug: position.marketSlug,
    ...(args.assetId ? { assetId: args.assetId } : {}),
    positionId: position._id,
    requestedAmountUsd6: repaidUsd6,
    executedAmountUsd6: repaidUsd6,
    amountUsd: plan.repayUsd,
    healthFactorWadBefore,
    healthFactorWadAfter,
    ...(args.multiplierBefore !== undefined ? { multiplierBefore: args.multiplierBefore } : {}),
    ...(args.multiplierAfter !== undefined ? { multiplierAfter: args.multiplierAfter } : {}),
    syntheticTxHash: hash,
    simulated: true,
    at: now,
  })
  await ctx.db.insert("liquidationActions", {
    wallet,
    liquidatorWallet: SANDBOX_LIQUIDATOR,
    intentId: args.intentId,
    positionId: position._id,
    ...(args.debtPositionId ? { debtPositionId: args.debtPositionId } : {}),
    marketSlug: position.marketSlug,
    repaidUsd6,
    seizedCollateralUsd6: numberToUsd6(plan.seizeUsd),
    liquidationBonusBps: Math.round(args.bonus * 10_000),
    healthFactorWadBefore,
    healthFactorWadAfter,
    syntheticTxHash: hash,
    at: now,
  })
  const market = await ctx.db
    .query("markets")
    .withIndex("by_scope_slug", (q) => q.eq("scope", args.marketScope).eq("slug", position.marketSlug))
    .unique()
  if (market) {
    await ctx.db.insert("walletEvents", {
      marketId: market._id,
      wallet,
      kind: "liquidation",
      amountUsd: plan.repayUsd,
      counterparty: SANDBOX_LIQUIDATOR,
      txHash: hash,
      blockNumber: 0,
      at: now,
    })
  }
}

/** The pass's idempotency key: one liquidation per stored revision of a position. */
const intentIdOf = (position: Doc<"positions">) => `liquidation-${String(position._id)}-${position.revision ?? 0}`

async function alreadyLiquidated(ctx: MutationCtx, wallet: string, intentId: string) {
  return Boolean(
    await ctx.db
      .query("transactions")
      .withIndex("by_wallet_intent", (q) => q.eq("wallet", wallet).eq("intentId", intentId))
      .first(),
  )
}

/** Scales the wallet's product-balance rows of one market by the share each state keeps. */
async function scaleProductRows(
  ctx: MutationCtx,
  table: "walletBorrowBalances" | "walletMultiplyBalances",
  wallet: string,
  marketSlug: string,
  keptByState: Record<string, number>,
  now: number,
) {
  const rows = await ctx.db
    .query(table)
    .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
    .collect()
  for (const row of rows) {
    const kept = keptByState[row.state]
    if (row.marketId !== marketSlug || kept === undefined || kept >= 1) continue
    await ctx.db.patch(row._id, {
      amount: Math.max(0, row.amount * kept),
      valueUsd: Math.max(0, row.valueUsd * kept),
      updatedAt: now,
    })
  }
}

/** Liquidates one Borrow position when its market's health is below 1.00. */
async function liquidateBorrowPosition(
  ctx: MutationCtx,
  wallet: string,
  position: Doc<"positions">,
  balances: readonly Doc<"walletBorrowBalances">[],
  now: number,
): Promise<Recorded | null> {
  const values = await liveBorrowValues(ctx, [position], balances)
  if (!values || !(values.debtUsd > 0) || !(values.collateralUsd > 0)) return null
  const healthFactorBefore = values.liquidationUsd / values.debtUsd
  if (healthFactorBefore >= 1) return null
  const intentId = intentIdOf(position)
  if (await alreadyLiquidated(ctx, wallet, intentId)) return null

  const [pool, market] = await Promise.all([
    ctx.db
      .query("pools")
      .withIndex("by_slug", (q) => q.eq("slug", position.marketSlug))
      .unique(),
    ctx.db
      .query("markets")
      .withIndex("by_scope_slug", (q) => q.eq("scope", "pool").eq("slug", position.marketSlug))
      .unique(),
  ])
  const maxLtvPct: number | undefined = pool?.maxLtvPct ?? market?.maxLtvPct
  if (maxLtvPct == null) return null
  const symbols: string[] =
    market?.constituents?.map((leg: { symbol: string }) => leg.symbol) ??
    market?.visuals?.map((visual: { symbol: string }) => visual.symbol) ??
    pool?.visuals?.map((visual: { symbol: string }) => visual.symbol) ??
    []
  const maxBonusPct = symbols.length > 0 ? sandboxPoolMaxLiquidationBonusPct(symbols) : MAX_LIQUIDATION_BONUS_PCT
  const bonus = (maxBonusPct / 100) * LIQUIDATION_BONUS_FACTOR
  const plan = planLiquidation({
    collateralUsd: values.collateralUsd,
    debtUsd: values.debtUsd,
    liquidationThreshold: values.liquidationUsd / values.collateralUsd,
    targetHealthFactor: targetHealthFactorFromMaxLtvPct(maxLtvPct),
    bonus,
  })
  if (!plan) return null

  const [legs, debts] = await Promise.all([
    ctx.db
      .query("positionCollateral")
      .withIndex("by_position", (q) => q.eq("positionId", position._id))
      .collect(),
    ctx.db
      .query("positionDebt")
      .withIndex("by_position", (q) => q.eq("positionId", position._id))
      .collect(),
  ])
  // The liquidator takes pledged collateral only; a leg not counted as collateral stays with the wallet.
  for (const leg of legs) {
    if (leg.collateralEnabled === false) continue
    if (plan.collateralKept <= 0) {
      await ctx.db.delete(leg._id)
      continue
    }
    await ctx.db.patch(leg._id, {
      collateralShares: keepShare(leg.collateralShares, plan.collateralKept),
      principalTokenAmount: keepShare(leg.principalTokenAmount, plan.collateralKept),
      ...(leg.collateralValueUsd6 !== undefined
        ? { collateralValueUsd6: keepShare(leg.collateralValueUsd6, plan.collateralKept) }
        : {}),
      updatedAt: now,
    })
  }
  for (const debt of debts) {
    if (plan.debtKept <= 0) {
      await ctx.db.delete(debt._id)
      continue
    }
    await ctx.db.patch(debt._id, {
      debtSharesUsd6: keepShare(debt.debtSharesUsd6, plan.debtKept),
      principalBorrowedUsd6: keepShare(debt.principalBorrowedUsd6, plan.debtKept),
      updatedAt: now,
    })
  }
  const legsLeft = legs.some((leg) => leg.collateralEnabled === false) || plan.collateralKept > 0
  await ctx.db.patch(position._id, {
    ...(position.collateralValueUsd6 !== undefined
      ? { collateralValueUsd6: keepShare(position.collateralValueUsd6, plan.collateralKept) }
      : {}),
    ...(position.debtValueUsd6 !== undefined ? { debtValueUsd6: keepShare(position.debtValueUsd6, plan.debtKept) } : {}),
    ...(typeof position.collateralValueUsd === "number"
      ? { collateralValueUsd: position.collateralValueUsd * plan.collateralKept }
      : {}),
    ...(typeof position.debtValueUsd === "number" ? { debtValueUsd: position.debtValueUsd * plan.debtKept } : {}),
    lastUpdatedAt: now,
    revision: (position.revision ?? 0) + 1,
    ...(legsLeft ? {} : { status: "closed", closedAt: now }),
  })

  // The wallet's pledged LP and debt rows, and the home cards that mirror them, keep what is left.
  await scaleProductRows(
    ctx,
    "walletBorrowBalances",
    wallet,
    position.marketSlug,
    { collateral: plan.collateralKept, debt: plan.debtKept },
    now,
  )
  const [homeCollateral, homeDebts] = await Promise.all([
    ctx.db
      .query("walletCollateralPositions")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("walletDebts")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
  ])
  for (const row of homeCollateral) {
    if (row.marketId !== position.marketSlug) continue
    if (plan.collateralKept <= 0) await ctx.db.delete(row._id)
    else
      await ctx.db.patch(row._id, {
        collateralUsd: row.collateralUsd * plan.collateralKept,
        borrowPowerUsd: row.borrowPowerUsd * plan.collateralKept,
        liquidationUsd: row.liquidationUsd * plan.collateralKept,
        updatedAt: now,
      })
  }
  for (const row of homeDebts) {
    if (row.marketId !== position.marketSlug) continue
    if (plan.debtKept <= 0) await ctx.db.delete(row._id)
    else await ctx.db.patch(row._id, { amountUsd: row.amountUsd * plan.debtKept, updatedAt: now })
  }

  // The market's totals: the debt repaid leaves each borrowed asset, the collateral taken leaves the pool.
  const debtTotal = values.debtUsd
  for (const debt of debts) {
    const owed = (Number(debt.debtSharesUsd6) * Number(debt.debtIndexRay)) / 1e33
    const share = debts.length === 1 || !(debtTotal > 0) ? 1 : Math.min(1, owed / debtTotal)
    await ctx.db.insert("marketLiquidityDeltas", {
      marketSlug: debt.assetId,
      borrowedDeltaUsd: -plan.repayUsd * share,
      suppliedDeltaUsd: 0,
      updatedAt: now,
    })
  }
  await ctx.db.insert("marketLiquidityDeltas", {
    marketSlug: position.marketSlug,
    borrowedDeltaUsd: 0,
    suppliedDeltaUsd: -plan.seizeUsd,
    updatedAt: now,
  })

  await recordLiquidation(ctx, {
    wallet,
    product: "borrow",
    position,
    intentId,
    plan,
    healthFactorBefore,
    bonus,
    assetId: debts[0]?.assetId,
    debtPositionId: debts[0]?._id,
    marketScope: "pool",
    now,
  })
  return { product: "borrow", marketSlug: position.marketSlug }
}

/** Collateral over equity: the leverage a loop's figures make. */
const leverageOf = (collateralUsd: number, debtUsd: number) =>
  collateralUsd > debtUsd && collateralUsd > 0 ? collateralUsd / (collateralUsd - debtUsd) : 1

/** Liquidates one loop when its health at today's collateral price is below 1.00. */
async function liquidateLoop(
  ctx: MutationCtx,
  wallet: string,
  position: Doc<"positions">,
  now: number,
): Promise<Recorded | null> {
  const catalog = getMultiplyMarketById(position.marketSlug)
  const amount = position.collateralAmount
  const debtUsd = position.debtValueUsd
  if (!catalog || typeof amount !== "number" || !(amount > 0) || typeof debtUsd !== "number" || !(debtUsd > 0)) {
    return null
  }
  const priceUsd = (await loopOraclePriceUsd(ctx, catalog.collateralAsset.symbol)) ?? catalog.collateralAsset.priceUsd
  const healthFactorBefore = liveLoopHealthFactor(position, priceUsd)
  if (typeof healthFactorBefore !== "number" || !(healthFactorBefore < 1) || !(priceUsd > 0)) return null
  const intentId = intentIdOf(position)
  if (await alreadyLiquidated(ctx, wallet, intentId)) return null

  const market = await ctx.db
    .query("markets")
    .withIndex("by_scope_slug", (q) => q.eq("scope", "multiply").eq("slug", position.marketSlug))
    .unique()
  // The Loop page lists 5% as the max bonus of a Stable loop and 7% for the rest.
  const maxBonusPct = market?.category === "stable" ? STABLE_MAX_LIQUIDATION_BONUS_PCT : MAX_LIQUIDATION_BONUS_PCT
  const bonus = (maxBonusPct / 100) * LIQUIDATION_BONUS_FACTOR
  const collateralUsd = amount * priceUsd
  const lt = catalog.risk.liquidationThreshold
  const plan = planLiquidation({
    collateralUsd,
    debtUsd,
    liquidationThreshold: lt,
    targetHealthFactor: catalog.risk.minHealthFactor,
    bonus,
  })
  if (!plan) return null

  const amountLeft = amount * plan.collateralKept
  const collateralLeftUsd = amountLeft * priceUsd
  const debtLeftUsd = debtUsd * plan.debtKept
  // The leverage at today's price, the one the liquidation acted on (the stored one is from the loop's last action).
  const multiplierBefore = leverageOf(collateralUsd, debtUsd)
  const multiplierAfter = plan.closed ? 1 : leverageOf(collateralLeftUsd, debtLeftUsd)
  await ctx.db.patch(position._id, {
    collateralAmount: amountLeft,
    collateralValueUsd: collateralLeftUsd,
    debtValueUsd: debtLeftUsd,
    multiplier: multiplierAfter,
    ltv: collateralLeftUsd > 0 ? debtLeftUsd / collateralLeftUsd : 0,
    healthFactor: debtLeftUsd > 0 ? (collateralLeftUsd * lt) / debtLeftUsd : "infinity",
    liquidationPrice: debtLeftUsd > 0 && amountLeft > 0 ? debtLeftUsd / (amountLeft * lt) : null,
    lastUpdatedAt: now,
    revision: (position.revision ?? 0) + 1,
    ...(plan.closed ? { status: "closed", closedAt: now } : {}),
  })
  await scaleProductRows(
    ctx,
    "walletMultiplyBalances",
    wallet,
    position.marketSlug,
    { position: plan.collateralKept, collateral: plan.collateralKept, debt: plan.debtKept },
    now,
  )
  await ctx.db.insert("marketLiquidityDeltas", {
    marketSlug: position.marketSlug,
    borrowedDeltaUsd: -plan.repayUsd,
    suppliedDeltaUsd: -plan.seizeUsd,
    updatedAt: now,
  })
  await recordLiquidation(ctx, {
    wallet,
    product: "multiply",
    position,
    intentId,
    plan,
    healthFactorBefore,
    bonus,
    marketScope: "multiply",
    multiplierBefore,
    multiplierAfter,
    now,
  })
  return { product: "multiply", marketSlug: position.marketSlug }
}

/** Liquidates every open Borrow position and loop of the wallet whose health factor is below 1.00. */
export async function runLiquidationPass(ctx: MutationCtx, wallet: string, now = Date.now()): Promise<Recorded[]> {
  const [positions, balances] = await Promise.all([
    ctx.db
      .query("positions")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
    ctx.db
      .query("walletBorrowBalances")
      .withIndex("by_wallet", (q) => q.eq("wallet", wallet))
      .collect(),
  ])
  const liquidated: Recorded[] = []
  for (const position of positions) {
    if (position.status !== "open") continue
    const done =
      position.product === "borrow"
        ? await liquidateBorrowPosition(ctx, wallet, position, balances, now)
        : position.product === "multiply"
          ? await liquidateLoop(ctx, wallet, position, now)
          : null
    if (done) liquidated.push(done)
  }
  if (liquidated.length === 0) return liquidated
  if (liquidated.some((row) => row.product === "borrow")) await appendServerRiskSnapshot(ctx, wallet, now, "liquidation")
  await appendPortfolioSnapshot(ctx, wallet, now)
  return liquidated
}

/** The pass for the signed-in Sandbox wallet: what it liquidated (nothing when every position is healthy). */
export const liquidateUnhealthy = mutation({
  args: { wallet: v.string() },
  handler: async (ctx, args) => {
    const wallet = await requireSandboxWallet(ctx, args.wallet)
    return { liquidated: await runLiquidationPass(ctx, wallet) }
  },
})
