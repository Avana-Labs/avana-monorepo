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
  /** Loop and Deleverage: the leverage to reach. */
  targetLeverage?: number
  /** Max slippage on swap output, liquidity and health factor (bps); the default when absent ("Auto"). */
  slippageBps?: number
  requestedAt: number
}

/** The front-end fee of a Loop action (Q-409): its fee action, token and amount, signed and paid inside the router call. */
export type LoopFeeLeg = {
  /** `loop` (basis: total borrowed), `deleverage` or `close` (basis: debt repaid). */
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
  /** Recurring net APY on equity: swap fees on the NFT minus borrow interest. One-off donations excluded. */
  netApy: number
}

/**
 * The exact AaveAdapter call the review shows. Execution sends these bytes and nothing else: a re-quote on submit
 * would sign something the LP never reviewed.
 */
export type LoopReviewedCall = {
  chainId: number
  /** The `AvanaBorrowRouter` the call is sent to. */
  router: Address
  /** The reviewed router arguments (`loopRouterCall`); sending adds the fee and its pull. */
  call: LoopRouterCall
  /** Unix seconds after which the chain rejects the call. */
  deadline: number
  /** The fee the wallet signs with the call, in the debt token; null without a fee (no rule, or a zero fee). */
  fee: LoopFeeLeg | null
  /** The hook's LoopExecutor, whose `LoopExecuted` / `UnwindExecuted` logs carry the receipt's totals. */
  executor?: Address | null
  /** An NFT still in the wallet: the Borrow pledge sent ahead of the loop in the same batch (B1q). */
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
  /** Steps in one confirmation (Loop), 1 for an unwind. */
  stepCount: number
  /** Account collateral factor (0..1): health = value × CF / debt. */
  collateralFactor: number
  amounts: {
    /** Loop: Σ borrowed. */
    borrowedUsd: number
    /** Deleverage and Close: debt repaid. */
    repaidUsd: number
    /** USD of NFT liquidity added (Loop) or removed (unwind, negative). */
    liquidityValueChangeUsd: number
    /** Close: estimated tokens returned to the wallet. */
    returnedUsd: number
  }
  rates: {
    /** Trailing swap-fee APR of in-range liquidity, donations excluded (0..1). */
    swapFeeApr: number
    /** The debt reserve's borrow cost as an APY (0..1), `LoopMarket.debt.borrowApy`: the rate Net APY is built on. */
    borrowApy: number
  }
  /** One-time cost of this execution: the loop's own swap fees on the hook pool. */
  executionCostUsd: number
  /** The pool token the loop swaps into (Loop) or out of (unwind). */
  otherSymbol: string
  /** The swap of the action: what is sold for what, the execution rate against the pool's mid price. */
  trade: {
    sold: number
    soldSymbol: string
    bought: number
    boughtSymbol: string
    /** Bought per sold, as executed (after the LP fee). */
    rate: number
    /** How far the execution rate is under the pool's mid price (%), LP fee included. */
    priceDifferencePct: number
  } | null
  /**
   * Routed debt (GHO) only: the two swap legs of the loop (debt into each pool token) and the routes' extra cost in
   * USD, shown in the review instead of the single trade.
   */
  routeLegs?: { sold: number; soldSymbol: string; bought: number; boughtSymbol: string; minBought: number }[]
  routeCostUsd?: number
  /** The front-end fee the batch sends (USD, 0 without one) and its fee action. */
  platformFee: { action: string; usd: number }
  /** Every fee the batch pays, in its token: a Loop that pledges the NFT first pays the pledge's too (S7-115). */
  fees?: TokenFigure[]
  /** The tokens the action sends back to the wallet, the fee not yet taken; dust under a cent left out. */
  receives?: TokenFigure[]
  /** Whether the batch takes the LP NFT from the wallet first. */
  pledges?: boolean
  /** What that LP is worth (USD), so "You send" states it beside the pair; absent when not known. */
  pledgedUsd?: number
  /**
   * Sandbox: the loop's collateral is a token the wallet holds (the Multiply engine's model), not an LP NFT. The wallet
   * sends that token in (`sends`) and a close hands it back (`receives`), so no LP is named (QA #15, #50).
   */
  tokenCollateral?: boolean
  /** The tokens the action takes from the wallet (Sandbox's token collateral). */
  sends?: TokenFigure[]
  reviewed: LoopReviewedCall | null
  /** The wallet prompts sending the reviewed call asks for, in order (`planLoopWalletSteps`); absent when not predicted. */
  walletSteps?: WalletStep[]
}

/** Totals `LoopExecuted` (or the unwind event) reported in the receipt. */
export type LoopExecutionTotals = {
  /** NFT liquidity change: positive for Loop, negative for an unwind. */
  liquidityChange: bigint
  finalDebt: bigint
  /** WAD; maxUint256 when no debt remains. */
  healthFactor: bigint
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
  /** Whether the fee was paid inside the router call (always, once sent: the routers take no call without it). */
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
