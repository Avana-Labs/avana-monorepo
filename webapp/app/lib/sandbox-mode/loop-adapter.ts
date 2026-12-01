"use client"

/* eslint-disable @typescript-eslint/no-explicit-any */
import { useMemo, useRef } from "react"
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
import { sandboxMultiplyIdOf } from "./loop-markets"
import { parseSandboxOpening } from "./loop-opening"
import { SANDBOX_WALLET } from "@sandbox/app/lib/sandbox-runtime/client"

/**
 * The Loop session's Sandbox adapter: Loop, Deleverage and Close on the Sandbox's Multiply
 * positions, simulated by the Sandbox's multiply engine and recorded in this tab.
 *
 * A Sandbox position loops one collateral token against one debt token. Loop raises it to the
 * target leverage on the same equity (the engine closes it and reopens it at the target, one
 * receipt), Deleverage lowers it, and Close repays the debt and returns the collateral to the
 * simulated wallet.
 */

type MultiplySession = {
  state: { markets: Record<string, any>; positions: Record<string, any> }
  createIntent(action: any): any
  executeTransaction(intent: any): Promise<{ receipt: { hash: string; status: string; timestamp: number; error?: string } }>
}

const NO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address
const NO_KEY = `0x${"0".repeat(64)}` as Hex
/** A reviewed call stands for the simulated action; nothing is ever sent to a chain. */
const SIMULATED_DEADLINE_SECONDS = 600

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

function positionOf(state: MultiplySession["state"], positionId: string) {
  const opening = parseSandboxOpening(positionId)
  if (opening) {
    const record = state.markets[opening.marketId]
    if (!record) return undefined
    const priceUsd = record.collateralAsset.priceUsd as number
    return {
      id: positionId,
      walletId: SANDBOX_WALLET,
      marketId: opening.marketId,
      collateralAmount: opening.amount,
      collateralValueUsd: opening.amount * priceUsd,
      debtValueUsd: 0,
      multiplier: 1,
      healthFactor: "infinity" as const,
      opening: true,
    }
  }
  return state.positions[positionId] as
    | {
        id: string
        walletId: string
        marketId: string
        collateralAmount: number
        collateralValueUsd: number
        debtValueUsd: number
        multiplier: number
        healthFactor: number | "infinity"
        opening?: boolean
      }
    | undefined
}

export function useSandboxLoopAdapter(multiply: MultiplySession | null | undefined): LoopSessionAdapter {
  const latest = useRef(multiply)
  latest.current = multiply
  const positionsKey = multiply ? JSON.stringify(Object.keys(multiply.state.positions)) + JSON.stringify(Object.values(multiply.state.positions).map((p: any) => [p.collateralValueUsd, p.debtValueUsd])) : ""

  return useMemo<LoopSessionAdapter>(() => {
    const session = () => {
      const current = latest.current
      if (!current) throw new Error("The Sandbox is still loading.")
      return current
    }

    const preview = async (intent: LoopIntent): Promise<LoopTransactionPreview> => {
      const { state } = session()
      const position = positionOf(state, intent.positionId)
      const record = state.markets[sandboxMultiplyIdOf(intent.marketSlug)]
      if (!position || !record) throw new Error("This position is no longer open.")
      const lt = record.risk.liquidationThreshold as number
      const supplyApy = record.economics.supplyApy as number
      const borrowApy = record.economics.borrowApy as number
      const before = metrics(position.collateralValueUsd, position.debtValueUsd, lt, supplyApy, borrowApy)
      const equity = Math.max(0, position.collateralValueUsd - position.debtValueUsd)
      const target = intent.actionType === "close" ? 1 : Math.max(1, intent.targetLeverage ?? before.leverage)
      const afterCollateral = intent.actionType === "close" ? 0 : equity * target
      const afterDebt = intent.actionType === "close" ? 0 : equity * (target - 1)
      const after = metrics(afterCollateral, afterDebt, lt, supplyApy, borrowApy)
      const errors: string[] = []
      const maxLeverage = record.risk.publicMaxMultiplier as number
      if (intent.actionType === "loop" && target <= before.leverage + 1e-9) errors.push("Choose a leverage above the current one.")
      if (intent.actionType === "deleverage" && target >= before.leverage - 1e-9) errors.push("Choose a leverage below the current one.")
      if (target > maxLeverage + 1e-9) errors.push(`The maximum leverage of this market is ${maxLeverage.toFixed(2)}x.`)
      const minHealth = record.risk.minHealthFactor as number
      if (typeof after.healthFactor === "number" && after.healthFactor < minHealth) {
        errors.push(`This leverage would bring the health factor under ${minHealth.toFixed(2)}.`)
      }
      const debtDelta = afterDebt - position.debtValueUsd
      const reviewed: LoopReviewedCall = {
        chainId: 1,
        router: NO_ADDRESS,
        call: { functionName: intent.actionType === "loop" ? "loop" : intent.actionType, args: [] } as any,
        deadline: Math.floor(Date.now() / 1000) + SIMULATED_DEADLINE_SECONDS,
        fee: null,
      }
      const healthLow = typeof after.healthFactor === "number" && after.healthFactor < minHealth * 1.2
      return {
        intent,
        allowed: errors.length === 0,
        warnings: [],
        validationErrors: errors,
        riskLabel: errors.length ? "danger" : healthLow ? "warning" : "safe",
        before,
        after,
        stepCount: intent.actionType === "loop" ? Math.max(1, Math.ceil(Math.log(target) / Math.log(1 / (1 - (record.risk.maxLtv as number))))) : 1,
        collateralFactor: record.risk.maxLtv as number,
        amounts: {
          borrowedUsd: Math.max(0, debtDelta),
          repaidUsd: Math.max(0, -debtDelta),
          liquidityValueChangeUsd: afterCollateral - position.collateralValueUsd,
          returnedUsd: intent.actionType === "close" ? equity : 0,
        },
        rates: { swapFeeApr: supplyApy, borrowApr: borrowApy },
        executionCostUsd: 0,
        otherSymbol: record.collateralAsset.symbol,
        trade: null,
        platformFee: { action: intent.actionType, usd: 0 },
        reviewed,
      }
    }

    const execute = async (intent: LoopIntent): Promise<LoopTransactionResult> => {
      const current = session()
      const position = positionOf(current.state, intent.positionId)
      const record = current.state.markets[sandboxMultiplyIdOf(intent.marketSlug)]
      if (!position || !record) throw new Error("This position is no longer open.")
      const run = async (action: any) => {
        const result = await current.executeTransaction(current.createIntent(action))
        if (result.receipt.status !== "success") throw new Error(result.receipt.error ?? "The simulated transaction failed.")
        return result.receipt
      }
      let receipt
      if (position.opening) {
        // Open the loop from wallet collateral at the target, as the Sandbox's Multiply does.
        const priceUsd = record.collateralAsset.priceUsd as number
        receipt = await run({
          type: "multiply",
          walletId: position.walletId,
          marketId: position.marketId,
          collateralAmount: position.collateralAmount,
          selectedMultiplier: intent.targetLeverage,
          collateralPriceUsd: priceUsd,
        })
      } else if (intent.actionType === "close") {
        receipt = await run({ type: "close", walletId: position.walletId, positionId: position.id })
      } else if (intent.actionType === "deleverage") {
        receipt = await run({
          type: "deleverage",
          walletId: position.walletId,
          positionId: position.id,
          targetMultiplier: intent.targetLeverage,
        })
      } else {
        // Raise leverage on the same equity: close, then reopen at the target with the returned collateral.
        const equityUsd = Math.max(0, position.collateralValueUsd - position.debtValueUsd)
        const priceUsd = position.collateralAmount > 0 ? position.collateralValueUsd / position.collateralAmount : record.collateralAsset.priceUsd
        await run({ type: "close", walletId: position.walletId, positionId: position.id })
        receipt = await run({
          type: "multiply",
          walletId: position.walletId,
          marketId: position.marketId,
          collateralAmount: equityUsd / priceUsd,
          selectedMultiplier: intent.targetLeverage,
          collateralPriceUsd: priceUsd,
        })
      }
      return {
        id: intent.id,
        hash: receipt.hash,
        status: "success",
        actionType: intent.actionType,
        timestamp: receipt.timestamp,
        chainId: 1,
        feeIncluded: false,
      }
    }

    return {
      previewTransaction: preview,
      executeTransaction: (intent) => execute(intent),
      readPositions: async (walletId: string, markets: readonly LoopMarket[]): Promise<LoopPosition[]> => {
        const current = latest.current
        if (!current) return []
        const bySlug = new Map(markets.map((market) => [market.poolSlug, market] as const))
        return Object.values(current.state.positions)
          .filter((position: any) => position.walletId.toLowerCase() === walletId.toLowerCase())
          .flatMap((position: any): LoopPosition[] => {
            const market = bySlug.get(position.marketId)
            if (!market) return []
            const equity = Math.max(0, position.collateralValueUsd - position.debtValueUsd)
            return [
              {
                id: position.id,
                marketSlug: position.marketId,
                chainId: market.chainId,
                marketId: market.marketId,
                positionKey: NO_KEY,
                tickLower: market.tickLower,
                tickUpper: market.tickUpper,
                liquidity: BigInt(Math.max(0, Math.round(position.collateralAmount * 1e6))),
                collateralValueUsd: position.collateralValueUsd,
                debtValueUsd: position.debtValueUsd,
                healthFactor: typeof position.healthFactor === "number" ? position.healthFactor : null,
                collateralFactor: market.collateralFactor,
                leverage: equity > 0 ? position.collateralValueUsd / equity : 1,
                debtReserveIds: [market.debt.reserveId],
                sharesAccount: false,
              },
            ]
          })
      },
      readLive: async () => null,
    }
    // Rebuilt when the Sandbox positions change, so the Loop session re-reads them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [positionsKey, Boolean(multiply)])
}
