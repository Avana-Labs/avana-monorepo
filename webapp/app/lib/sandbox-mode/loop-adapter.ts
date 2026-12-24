"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useMemo, useRef, useState } from "react"
import type { Address, Hex } from "viem"
import type { LoopSessionAdapter } from "@/app/lib/loop-system/use-loop-session"
import type {
  LoopIntent,
  LoopMetricsSnapshot,
  LoopReviewedCall,
  LoopTransactionPreview,
  LoopTransactionResult,
} from "@/app/lib/loop-system/contracts"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { loopNetApy } from "@/app/lib/loop-system/read-model"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { sandboxLoopBandFeeApr, sandboxMultiplyIdOf } from "./loop-markets"
import { parseSandboxAdding, parseSandboxOpening } from "./loop-opening"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"
import { canonicalTokenSymbol } from "@sandbox/app/lib/tokens/canonical-symbol"

/**
 * The Loop session's Sandbox adapter: Loop, Deleverage and Close on the Sandbox's Multiply
 * positions, simulated by the Sandbox's multiply engine and recorded in this tab.
 *
 * A Sandbox position loops one collateral token against one debt token. Opening loops the USD value
 * the wallet pledges to the target; Loop on an open position raises it to the target on its own
 * equity, plus any collateral the wallet adds to it (`sandbox-add:` ids); Deleverage lowers it; Close repays the debt
 * and returns the collateral to the simulated wallet.
 *
 * Every quote is the engine's own preview of the exact action `executeTransaction` sends, valued at
 * the engine's oracle price (the price its ledger checks the action against), so an action the
 * review allows is one the engine accepts.
 */

/** The engine's preview of one action (the fields read here). */
type EnginePreview = {
  allowed: boolean
  validationErrors: string[]
  before: { collateralValueUsd: number; debtValueUsd: number }
  after: { collateralValueUsd: number; debtValueUsd: number }
  simulationSummary?: { loopCount?: number }
}

export type SandboxMultiplySession = {
  state: {
    markets: Record<string, any>
    positions: Record<string, any>
    walletBalancesUsd?: Record<string, Record<string, number>>
  }
  createIntent(action: any): any
  previewTransaction(intent: any): Promise<EnginePreview>
  executeTransaction(intent: any): Promise<{
    receipt: { hash: string; status: string; timestamp: number; error?: string }
  }>
}

/** One engine oracle row (`prices:getPrices`). */
export type SandboxPriceRow = { symbol: string; priceUsd: number; status?: string }

const NO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address
const NO_KEY = `0x${"0".repeat(64)}` as Hex
/** A reviewed call stands for the simulated action; nothing is ever sent to a chain. */
const SIMULATED_DEADLINE_SECONDS = 600
/** How long a Sandbox wallet still empty once its session has hydrated is taken as not read yet. */
const EMPTY_WALLET_WAIT_MS = 600
/** How long the Loop forms wait for the saved Sandbox wallet before taking the wallet as read. */
const HYDRATION_GIVE_UP_MS = 6000
/**
 * Under the market's maximum by less than this, a position has no leverage left to add: the engine stops looping 0.02
 * short of its target (multiply-engine/formulas.ts), so a loop sent to the max lands there, and must read "at max".
 */
const MAX_LEVERAGE_EPSILON = 0.025

export const SANDBOX_LOOP_MESSAGES = {
  aboveCurrent: "Choose a leverage above the position's current leverage.",
  belowCurrent: "Choose a leverage below the position's current leverage.",
  aboveMax: "This leverage is above the market's maximum.",
  atMax: "This position is already at the market's maximum leverage.",
  healthFactor: "This leverage leaves the health factor below the market's minimum.",
  priceImpact: "The price impact of this change is too high. Lower the target.",
  balance: "Amount exceeds the available balance.",
  noDebt: "This position has no debt to repay.",
  prices: "Prices for this pool are unavailable. Try again shortly.",
  closed: "Choose a pledged position in this market.",
  tooSmall: "Amount too small",
  unavailable: "Action unavailable",
} as const

/** The engine's (English, internal) reasons as the Loop messages the UI translates. */

/**
 * The Avana platform fee of a Sandbox Loop action, on the basis the chain quote uses (app/lib/loop-system/chain.ts): a
 * loop pays 10 bps (the fee rules' rate) of what it borrows, a deleverage or close of what it repays, through the same
 * `frontendFeeUsd` every other action's fee row reads. It read $0 on every Sandbox Loop (SQ23).
 */
export function sandboxLoopPlatformFee(action: string, borrowedUsd: number, repaidUsd: number) {
  const basisUsd = action === "loop" ? borrowedUsd : repaidUsd
  return { action, usd: frontendFeeUsd(action, basisUsd) }
}

export function sandboxLoopMessage(engineError: string): string {
  const reason = engineError.toLowerCase()
  if (reason.includes("above the current multiplier")) return SANDBOX_LOOP_MESSAGES.aboveCurrent
  if (reason.includes("lower than the current multiplier")) return SANDBOX_LOOP_MESSAGES.belowCurrent
  if (reason.includes("public maximum") || reason.includes("cannot exceed")) return SANDBOX_LOOP_MESSAGES.aboveMax
  if (reason.includes("health factor") || reason.includes("ltv")) return SANDBOX_LOOP_MESSAGES.healthFactor
  if (reason.includes("price impact")) return SANDBOX_LOOP_MESSAGES.priceImpact
  if (reason.includes("no debt")) return SANDBOX_LOOP_MESSAGES.noDebt
  if (reason.includes("price is stale")) return SANDBOX_LOOP_MESSAGES.prices
  if (reason.includes("unknown position") || reason.includes("no open position")) return SANDBOX_LOOP_MESSAGES.closed
  // A few cents of collateral borrows less than the engine counts as debt (#76): say the amount is too small.
  if (reason.includes("must be positive")) return SANDBOX_LOOP_MESSAGES.tooSmall
  return SANDBOX_LOOP_MESSAGES.unavailable
}

function metrics(collateralValueUsd: number, debtValueUsd: number, lt: number, supplyApy: number, borrowApy: number): LoopMetricsSnapshot {
  const equity = Math.max(0, collateralValueUsd - debtValueUsd)
  const leverage = equity > 0 ? collateralValueUsd / equity : 1
  return {
    collateralValueUsd,
    debtValueUsd,
    leverage,
    ltv: collateralValueUsd > 0 ? debtValueUsd / collateralValueUsd : 0,
    healthFactor: debtValueUsd > 0 ? (collateralValueUsd * lt) / debtValueUsd : "infinity",
    netApy: loopNetApy(supplyApy, borrowApy, leverage),
  }
}

/**
 * The engine's oracle price of a market's collateral token, else the market record's own. `lastKnown` values what the
 * wallet already holds: a price the engine no longer acts on (older than 45 minutes) is still the last one it had, and
 * the catalog's built-in price can be a third off, which showed as a jump in a loop's value.
 */
export function sandboxCollateralPriceUsd(
  record: any,
  prices: readonly SandboxPriceRow[] | null | undefined,
  options: { lastKnown?: boolean } = {},
): number {
  const symbol = String(record?.collateralAsset?.symbol ?? "").toLowerCase()
  const row = prices?.find((entry) => entry.symbol.toLowerCase() === symbol)
  const usable = row && Number.isFinite(row.priceUsd) && row.priceUsd > 0
  if (usable && (options.lastKnown || row.status !== "invalid")) return row.priceUsd
  return record?.collateralAsset?.priceUsd as number
}

type SandboxPosition = {
  id: string
  walletId: string
  marketId: string
  collateralAmount: number
  collateralValueUsd: number
  debtValueUsd: number
  opening: boolean
  /** USD of collateral the wallet adds to this open position (already counted in the values above). */
  addUsd?: number
}

/** The position an intent names, valued at `priceUsd`: an open one, or one about to open. */
function positionOf(state: SandboxMultiplySession["state"], positionId: string, priceOf: (record: any) => number): SandboxPosition | undefined {
  const opening = parseSandboxOpening(positionId)
  if (opening) {
    const record = state.markets[opening.marketId]
    if (!record) return undefined
    const priceUsd = priceOf(record)
    return {
      id: positionId,
      walletId: SANDBOX_WALLET,
      marketId: opening.marketId,
      collateralAmount: opening.amountUsd / priceUsd,
      collateralValueUsd: opening.amountUsd,
      debtValueUsd: 0,
      opening: true,
    }
  }
  const adding = parseSandboxAdding(positionId)
  const position = state.positions[adding?.positionId ?? positionId]
  if (!position) return undefined
  const record = state.markets[position.marketId]
  const priceUsd = record ? priceOf(record) : 0
  const addUsd = adding?.amountUsd ?? 0
  return {
    id: position.id,
    walletId: position.walletId,
    marketId: position.marketId,
    collateralAmount: position.collateralAmount + (priceUsd > 0 ? addUsd / priceUsd : 0),
    collateralValueUsd: (record ? position.collateralAmount * priceUsd : position.collateralValueUsd) + addUsd,
    debtValueUsd: position.debtValueUsd,
    opening: false,
    ...(addUsd > 0 ? { addUsd } : {}),
  }
}

/** The engine action an intent stands for. */
function engineAction(intent: LoopIntent, position: SandboxPosition, priceUsd: number) {
  const target = Math.max(1, intent.targetLeverage ?? 1)
  if (position.opening) {
    return {
      type: "multiply",
      walletId: position.walletId,
      marketId: position.marketId,
      collateralAmount: position.collateralAmount,
      selectedMultiplier: target,
      collateralPriceUsd: priceUsd,
    }
  }
  if (intent.actionType === "close") {
    return { type: "close", walletId: position.walletId, positionId: position.id, collateralPriceUsd: priceUsd }
  }
  if (intent.actionType === "deleverage") {
    return {
      type: "deleverage",
      walletId: position.walletId,
      positionId: position.id,
      targetMultiplier: target,
      collateralPriceUsd: priceUsd,
    }
  }
  // Raise the open position on its own equity, with the collateral the wallet adds to it.
  const addUsd = position.addUsd ?? 0
  const equityUsd = Math.max(0, position.collateralValueUsd - position.debtValueUsd)
  return {
    type: "multiply",
    walletId: position.walletId,
    marketId: position.marketId,
    collateralAmount: Math.max(equityUsd / priceUsd, Number.MIN_VALUE),
    selectedMultiplier: target,
    collateralPriceUsd: priceUsd,
    releverage: true,
    ...(addUsd > 0 ? { addCollateralAmount: addUsd / priceUsd } : {}),
  }
}

/**
 * The Loop session's view of the wallet's Sandbox positions: every open Multiply position in a listed
 * market, valued at the engine's oracle price.
 */
export function sandboxLoopPositions(
  state: SandboxMultiplySession["state"],
  walletId: string,
  markets: readonly LoopMarket[],
  priceOf: (record: any) => number,
): LoopPosition[] {
  const bySlug = new Map(markets.map((market) => [market.poolSlug, market] as const))
  return Object.values(state.positions)
    .filter((position: any) => String(position.walletId).toLowerCase() === walletId.toLowerCase())
    .flatMap((position: any): LoopPosition[] => {
      const market = bySlug.get(position.marketId)
      if (!market) return []
      const record = state.markets[position.marketId]
      const collateralValueUsd = record ? position.collateralAmount * priceOf(record) : position.collateralValueUsd
      const debtValueUsd = position.debtValueUsd as number
      if (!(collateralValueUsd > 0) && !(debtValueUsd > 0)) return []
      const equity = Math.max(0, collateralValueUsd - debtValueUsd)
      const liquidationThreshold = record?.risk?.liquidationThreshold as number | undefined
      return [
        {
          id: position.id,
          marketSlug: position.marketId,
          chainId: market.chainId,
          marketId: market.marketId,
          positionKey: NO_KEY,
          tickLower: market.tickLower,
          tickUpper: market.tickUpper,
          liquidity: BigInt(Math.max(0, Math.round((Number(position.collateralAmount) || 0) * 1e6))),
          collateralValueUsd,
          debtValueUsd,
          healthFactor:
            debtValueUsd > 0 && liquidationThreshold != null
              ? (collateralValueUsd * liquidationThreshold) / debtValueUsd
              : typeof position.healthFactor === "number"
                ? position.healthFactor
                : null,
          collateralFactor: market.collateralFactor,
          leverage: equity > 0 ? collateralValueUsd / equity : 1,
          debtReserveIds: [market.debt.reserveId],
          sharesAccount: false,
          ...(typeof position.openedAt === "number" ? { openedAtMs: position.openedAt } : {}),
          liquidationPriceUsd:
            typeof position.liquidationPrice === "number" && Number.isFinite(position.liquidationPrice)
              ? position.liquidationPrice
              : null,
        },
      ]
    })
}

export function useSandboxLoopAdapter(
  multiply: SandboxMultiplySession | null | undefined,
  prices?: readonly SandboxPriceRow[] | null,
): LoopSessionAdapter {
  const latest = useRef(multiply)
  latest.current = multiply
  /** The markets the app lists: the rates Portfolio values a loop at, so the quote and the receipt state the same. */
  const listedMarkets = useRef<readonly LoopMarket[]>([])
  const latestPrices = useRef(prices)
  latestPrices.current = prices
  const positionsKey = multiply
    ? JSON.stringify(
        Object.values(multiply.state.positions).map((p: any) => [p.id, p.collateralAmount, p.debtValueUsd]),
      )
    : ""
  const pricesKey = JSON.stringify((prices ?? []).map((row) => [row.symbol, row.priceUsd]))
  const budgetKey = multiply ? JSON.stringify(multiply.state.walletBalancesUsd?.[SANDBOX_WALLET] ?? {}) : ""
  // The engine opens on an empty wallet and fills it a moment later: until then "no loops" and "no funds" are not
  // known, and the forms read "Open a loop" and "Swap for ETH" for a wallet that holds both. The session says when
  // the saved wallet has arrived (`isHydrated` stays false until Convex hands it over, 1.5-2 s on a cold load); a
  // wallet still empty a short wait after that is taken at its word.
  const budgetFilled = budgetKey.length > 2
  const sessionHydrated = Boolean(multiply) && (multiply as { isHydrated?: boolean }).isHydrated !== false
  // Should the saved wallet never arrive (Convex unreachable), the form opens anyway after a few seconds.
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (!multiply || sessionHydrated || gaveUp) return undefined
    const timer = setTimeout(() => setGaveUp(true), HYDRATION_GIVE_UP_MS)
    return () => clearTimeout(timer)
  }, [Boolean(multiply), sessionHydrated, gaveUp])
  const hydrated = sessionHydrated || gaveUp
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    if (!hydrated || budgetFilled || waited) return undefined
    const timer = setTimeout(() => setWaited(true), EMPTY_WALLET_WAIT_MS)
    return () => clearTimeout(timer)
  }, [hydrated, budgetFilled, waited])
  // The loops can land before the funds, which wait for the markets' prices.
  const budgetRead = budgetFilled || waited
  const walletRead = positionsKey.length > 2 || budgetRead

  return useMemo<LoopSessionAdapter>(() => {
    const session = () => {
      const current = latest.current
      if (!current) throw new Error("The Sandbox is still loading.")
      return current
    }
    const priceOf = (record: any) => sandboxCollateralPriceUsd(record, latestPrices.current)
    const heldPriceOf = (record: any) => sandboxCollateralPriceUsd(record, latestPrices.current, { lastKnown: true })

    /** The quote of an intent and the engine action it sends. */
    const quote = async (intent: LoopIntent) => {
      const current = session()
      const { state } = current
      const record = state.markets[sandboxMultiplyIdOf(intent.marketSlug)]
      const position = record ? positionOf(state, intent.positionId, priceOf) : undefined
      if (!position || !record || position.marketId !== record.id) throw new Error("This position is no longer open.")
      const priceUsd = priceOf(record)
      const lt = record.risk.liquidationThreshold as number
      // The fee APR the Loop market quotes (the pair's listed figure on the Avana band), so the quote's Net APY
      // matches the market's.
      // The rates are the listed market's own: the engine's record can lag it, and a receipt read 18.19% where Portfolio
      // read 18.38% seconds later.
      const listed = listedMarkets.current.find((market) => market.poolSlug === record.id)
      const supplyApy = listed?.swapFeeApr ?? sandboxLoopBandFeeApr(record)
      const borrowApy = listed?.debt.borrowApy ?? (record.economics.borrowApy as number)
      const maxLeverage = record.risk.publicMaxMultiplier as number
      // A top-up's "before" is the position as it stands; its leverage once the top-up lands is the ruler's floor.
      const addUsd = position.addUsd ?? 0
      const before = metrics(position.collateralValueUsd - addUsd, position.debtValueUsd, lt, supplyApy, borrowApy)
      const target = intent.actionType === "close" ? 1 : Math.max(1, intent.targetLeverage ?? before.leverage)

      // The Loop rules first, in the Loop's own words; then whatever the engine itself rejects.
      const errors: string[] = []
      if (position.opening) {
        const availableUsd = state.walletBalancesUsd?.[position.walletId.toLowerCase()]?.[position.marketId]
        if (typeof availableUsd === "number" && position.collateralValueUsd > availableUsd + 0.01) {
          errors.push(SANDBOX_LOOP_MESSAGES.balance)
        }
        if (target > maxLeverage + 1e-9) errors.push(SANDBOX_LOOP_MESSAGES.aboveMax)
      } else if (addUsd > 0) {
        const availableUsd = state.walletBalancesUsd?.[position.walletId.toLowerCase()]?.[position.marketId]
        if (typeof availableUsd === "number" && addUsd > availableUsd + 0.01) errors.push(SANDBOX_LOOP_MESSAGES.balance)
        if (intent.actionType !== "loop") errors.push(SANDBOX_LOOP_MESSAGES.aboveCurrent)
        else if (target > maxLeverage + 1e-9) errors.push(SANDBOX_LOOP_MESSAGES.aboveMax)
      } else if (intent.actionType === "loop") {
        if (before.leverage >= maxLeverage - MAX_LEVERAGE_EPSILON) errors.push(SANDBOX_LOOP_MESSAGES.atMax)
        else if (target > maxLeverage + 1e-9) errors.push(SANDBOX_LOOP_MESSAGES.aboveMax)
        else if (target <= before.leverage + 1e-6) errors.push(SANDBOX_LOOP_MESSAGES.aboveCurrent)
      } else if (intent.actionType === "deleverage" && target >= before.leverage - 1e-6) {
        errors.push(SANDBOX_LOOP_MESSAGES.belowCurrent)
      }

      const action = engineAction(intent, position, priceUsd)
      const engineIntent = current.createIntent(action)
      const simulated: EnginePreview = await current.previewTransaction(engineIntent).catch((error: unknown) => ({
        allowed: false,
        validationErrors: [error instanceof Error ? error.message : String(error)],
        before: { collateralValueUsd: position.collateralValueUsd, debtValueUsd: position.debtValueUsd },
        after: { collateralValueUsd: position.collateralValueUsd, debtValueUsd: position.debtValueUsd },
      }))
      if (errors.length === 0 && !simulated.allowed) {
        errors.push(sandboxLoopMessage(simulated.validationErrors[0] ?? ""))
      }

      const afterCollateral = intent.actionType === "close" ? 0 : simulated.after.collateralValueUsd
      const afterDebt = intent.actionType === "close" ? 0 : simulated.after.debtValueUsd
      const after = metrics(afterCollateral, afterDebt, lt, supplyApy, borrowApy)
      const minHealth = record.risk.minHealthFactor as number
      const healthLow = typeof after.healthFactor === "number" && after.healthFactor < minHealth * 1.2
      // Only a health-factor rule is a liquidation risk: a balance or leverage-range error left a "Risk of
      // liquidation" banner beside "Action unavailable" with no debt at all (SQ20).
      const healthBlocked = errors.includes(SANDBOX_LOOP_MESSAGES.healthFactor)
      const debtDelta = afterDebt - position.debtValueUsd
      const equity = Math.max(0, position.collateralValueUsd - position.debtValueUsd)
      const reviewed: LoopReviewedCall = {
        chainId: 1,
        router: NO_ADDRESS,
        call: { functionName: intent.actionType, args: [] } as any,
        deadline: Math.floor(Date.now() / 1000) + SIMULATED_DEADLINE_SECONDS,
        fee: null,
      }
      const platformFee = sandboxLoopPlatformFee(intent.actionType, Math.max(0, debtDelta), Math.max(0, -debtDelta))
      // The engine's swaps lose a little of what they borrow (its price impact): a $1,000 loop at 3x borrows $1,992.03
      // and adds $1,988.04, so its equity lands at $996.01. That is the swap's cost, not a second fee: the review states
      // it as the execution cost, as Sepolia's quote states its swap fees, so the equity it shows adds up (F4). A close
      // returns the equity less the fee (below), so it has no row here.
      const executionCostUsd =
        intent.actionType === "close" ? 0 : Math.max(0, equity - Math.max(0, afterCollateral - afterDebt))
      // The fee leaves the wallet in the collateral token, the one the action sends or a close hands back, as the
      // engine charges it (`recordTransaction`): named, so the review says what it takes (F3).
      // The token's own casing: the market row's upper-cased symbol read "0.002034 CBETH" (QA, 23 Dec).
      const collateralSymbol = canonicalTokenSymbol(record.collateralAsset.symbol as string) ?? (record.collateralAsset.symbol as string)
      const inToken = (usd: number) => (priceUsd > 0 ? [{ symbol: collateralSymbol, amount: usd / priceUsd, usd }] : undefined)
      const fees = platformFee.usd > 0 ? inToken(platformFee.usd) : undefined
      const pledgedUsd = position.opening ? position.collateralValueUsd : addUsd
      // What the wallet sends and gets back is the collateral token itself, as the engine debits and credits it
      // (`multiplyLiquidDebit`, the close's released equity): no LP moves in a Sandbox loop (QA #15, #50). A close hands
      // back the equity, the fee then taken from it in the same token.
      const sends = pledgedUsd > 0 ? inToken(pledgedUsd) : undefined
      const receives = intent.actionType === "close" && equity > 0 ? inToken(equity) : undefined
      const preview: LoopTransactionPreview = {
        intent,
        allowed: errors.length === 0,
        warnings: [],
        validationErrors: errors,
        riskLabel: healthBlocked ? "danger" : healthLow ? "warning" : "safe",
        before,
        after,
        stepCount:
          intent.actionType === "loop" || position.opening ? Math.max(1, simulated.simulationSummary?.loopCount ?? 1) : 1,
        collateralFactor: record.risk.maxLtv as number,
        amounts: {
          borrowedUsd: Math.max(0, debtDelta),
          repaidUsd: Math.max(0, -debtDelta),
          liquidityValueChangeUsd: afterCollateral - before.collateralValueUsd,
          // The fee comes out of what a close returns, as on chain: "Final withdrawal" left it in (14 Dec 2026).
          returnedUsd: intent.actionType === "close" ? Math.max(0, equity - platformFee.usd) : 0,
        },
        rates: { swapFeeApr: supplyApy, borrowApy },
        executionCostUsd,
        otherSymbol: collateralSymbol,
        trade: null,
        platformFee,
        ...(fees ? { fees } : {}),
        tokenCollateral: true,
        ...(sends ? { sends } : {}),
        ...(receives ? { receives } : {}),
        reviewed,
      }
      return { preview, action }
    }

    const execute = async (intent: LoopIntent): Promise<LoopTransactionResult> => {
      const current = session()
      const { preview, action } = await quote(intent)
      // The engine checks the action again as it runs; a rejection must never read as a success.
      if (!preview.allowed) throw new Error(preview.validationErrors[0] ?? SANDBOX_LOOP_MESSAGES.unavailable)
      const result = await current.executeTransaction(current.createIntent(action))
      const receipt = result.receipt
      if (receipt.status !== "success") throw new Error(sandboxLoopMessage(receipt.error ?? ""))
      return {
        id: intent.id,
        hash: receipt.hash,
        status: "success",
        actionType: intent.actionType,
        timestamp: receipt.timestamp,
        chainId: 1,
        // The receipt states the fee the review quoted, as every other Sandbox action's receipt does.
        feeIncluded: true,
      }
    }

    return {
      previewTransaction: async (intent) => (await quote(intent)).preview,
      executeTransaction: (intent) => execute(intent),
      readPositions: async (walletId: string, markets: readonly LoopMarket[]): Promise<LoopPosition[]> => {
        listedMarkets.current = markets
        const current = latest.current
        // Prices still on their way: a loop valued at the catalog's price would jump when the engine's arrive.
        if (!current || !walletRead || latestPrices.current === undefined) throw new Error("The Sandbox is still loading.")
        return sandboxLoopPositions(current.state, walletId, markets, heldPriceOf)
      },
      readLive: async () => null,
      openingBudgetUsd: (walletId: string, market: LoopMarket) => {
        const budgets = latest.current?.state.walletBalancesUsd?.[walletId.toLowerCase()]
        // Not read yet: no budget to state, so the form does not ask to swap for a token the wallet may hold.
        if (!budgets || !budgetRead) return null
        const budget = budgets[market.poolSlug]
        return typeof budget === "number" && Number.isFinite(budget) ? Math.max(0, budget) : 0
      },
    }
    // Rebuilt when the Sandbox positions, prices or wallet budget change, so the Loop session re-reads them.
  }, [positionsKey, pricesKey, prices === undefined, budgetKey, Boolean(multiply), walletRead, budgetRead])
}
