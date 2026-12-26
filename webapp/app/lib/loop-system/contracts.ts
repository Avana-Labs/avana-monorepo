import type { Address } from "viem"
import type { TokenFigure } from "@/app/lib/action-system/wallet-flow"
import type { WalletStep } from "@/app/lib/routers/wallet-steps"
import type { LoopPledge, LoopRouterCall } from "./chain"

export type LoopActionType = "loop" | "deleverage" | "close"
export type LoopTransactionStatus = "idle" | "pending" | "success" | "failed"
export type LoopRiskLabel = "safe" | "warning" | "danger"

/** What the LP asked for. The quote turns it into the exact call reviewed and signed. */
export type LoopIntent = {
  id: string
  actionType: LoopActionType
  walletId: string
  marketSlug: string
  positionId: string
  targetLeverage?: number
  /** Max slippage on swap output, liquidity and health factor (bps); the default when absent ("Auto"). */
  slippageBps?: number
  requestedAt: number
}

/** The front-end fee of a Loop action: its fee action, token and amount, signed and paid inside the router call. */
export type LoopFeeLeg = {
  action: string
  token: Address
  amount: bigint
  usd: number
}

export type LoopMetricsSnapshot = {
  collateralValueUsd: number
  debtValueUsd: number
  leverage: number
  ltv: number
  healthFactor: number | "infinity"
  netApy: number
}

/**
 * The exact AaveAdapter call the review shows. Execution sends these bytes and nothing else: a re-quote on submit
 * would sign something the LP never reviewed.
 */
export type LoopReviewedCall = {
  chainId: number
  router: Address
  call: LoopRouterCall
  deadline: number
  /** The fee the wallet signs with the call, in the debt token; null without a fee (no rule, or a zero fee). */
  fee: LoopFeeLeg | null
  /** The hook's LoopExecutor, whose `LoopExecuted` / `UnwindExecuted` logs carry the receipt's totals. */
  executor?: Address | null
  pledge?: LoopPledge
}

export type LoopTransactionPreview = {
  intent: LoopIntent
  allowed: boolean
  warnings: string[]
  validationErrors: string[]
  riskLabel: LoopRiskLabel
  before: LoopMetricsSnapshot
  after: LoopMetricsSnapshot
  /** Gas the simulation used, when the node says. */
  gasUnits?: number
  stepCount: number
  collateralFactor: number
  amounts: {
    borrowedUsd: number
    repaidUsd: number
    /** USD of NFT liquidity added (Loop) or removed (unwind, negative). */
    liquidityValueChangeUsd: number
    /** Close: estimated tokens returned to the wallet. */
    returnedUsd: number
  }
  rates: {
    swapFeeApr: number
    borrowApy: number
  }
  /** One-time cost of this execution: the loop's own swap fees on the hook pool. */
  executionCostUsd: number
  otherSymbol: string
  trade: {
    sold: number
    soldSymbol: string
    bought: number
    boughtSymbol: string
    rate: number
    priceDifferencePct: number
  } | null
  routeLegs?: { sold: number; soldSymbol: string; bought: number; boughtSymbol: string; minBought: number }[]
  routeCostUsd?: number
  platformFee: { action: string; usd: number }
  fees?: TokenFigure[]
  /** The tokens the action sends back to the wallet, the fee not yet taken; dust under a cent left out. */
  receives?: TokenFigure[]
  pledges?: boolean
  pledgedUsd?: number
  tokenCollateral?: boolean
  sends?: TokenFigure[]
  reviewed: LoopReviewedCall | null
  walletSteps?: WalletStep[]
}

export type LoopExecutionTotals = {
  /** NFT liquidity change: positive for Loop, negative for an unwind. */
  liquidityChange: bigint
  finalDebt: bigint
  /** WAD; maxUint256 when no debt remains. */
  healthFactor: bigint
  /** Debt the unwind repaid, in the debt token's units. */
  repaid?: bigint
  /** The tokens the transaction sent to the wallet (ERC-20 transfers), by token address. */
  received?: { token: string; amount: bigint }[]
}

export type LoopTransactionResult = {
  id: string
  hash: string
  status: LoopTransactionStatus
  actionType: LoopActionType
  timestamp: number
  chainId?: number
  error?: string
  /** The reviewed quote's deadline passed or its simulation failed: the LP must review a fresh quote. */
  expired?: boolean
  feeIncluded?: boolean
  totals?: LoopExecutionTotals
}

export type LoopTransactionHistoryItem = {
  id: string
  walletId: string
  marketId: string
  positionId: string
  kind: LoopActionType
  status: LoopTransactionStatus
  amountUsd: number
  leverageBefore: number
  leverageAfter: number
  timestamp: number
  hash: string
}
