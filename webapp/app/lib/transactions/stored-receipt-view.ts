import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { inferActivityTokenSymbol, inferActivityTokenSymbols } from "@/app/dashboard/recent-activity"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { syntheticBlockFromTime } from "@/app/lib/action-system/synthetic-receipt"
import { tokenFigure, walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { formatDate, formatDisplayDate, formatMultiple, formatPointsValue } from "@/app/lib/format"
import { mapSandboxActivityRows } from "@/app/lib/sandbox-mode/sandbox-activity"
import type { SwapTransactionRecord } from "@/app/lib/swap-system/quote-types"
import { getSwapAsset } from "@/app/lib/swap-system/catalog"
import { getTokenIconMeta } from "@/app/lib/token-icons"

/**
 * The receipt of a stored Sandbox transaction, rebuilt in the layout every action ends on (`ActionSuccessStage`): one
 * small receipt reading "<Verb> successful", the action's token (a pool's or a Loop's two tokens), the amount row, the
 * rate row where the action has one, and the hash. Used when this browser did not keep the receipt the action showed
 * (`receipt-snapshots`): another device, the starter history, an older row.
 */

/** A stored Sandbox transaction as the engine returns it (`sandbox/transactions:getTransactionByHash`). */
export type SandboxReceiptRow = {
  at: number
  syntheticTxHash: string
  amountUsd: number
  product?: string
  kind?: string
  status?: string
  marketSlug?: string | null
  assetId?: string | null
  /** Lend: the token quantity moved. */
  tokenAmount?: number
  multiplierBefore?: number
  multiplierAfter?: number
  swapInputSymbol?: string
  swapOutputSymbol?: string
  swapInputAmount?: number
  swapOutputAmount?: number
  swapProvider?: string
  swapQuoteId?: string
  swapNetworkFeeUsd?: number
  swapMinOutputAmount?: number
  swapPriceImpactPct?: number
  swapSlippageBps?: number
  /** A points redemption: the points spent, the discount and when it ends. */
  redeemPoints?: number
  redeemBps?: number
  redeemEndsAt?: number
}

type PriceOf = (symbol: string) => number | undefined

/** The verb each action's own receipt reads (`ActionDescriptor.primaryVerb`, Umbrella's and Loop's pages). */
const VERBS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  swap: { swap: "Swap" },
  lend: { deposit: "Deposit", withdraw: "Withdraw", claim: "Claim" },
  borrow: {
    deposit: "Pledge",
    withdraw: "Remove",
    // Borrow's fee claim reads "Collect fees"; Umbrella's and Rewards' claims keep "Claim" (empty-states spec, decision 10).
    claim: "Collect fees",
    borrow: "Borrow",
    repay: "Repay",
    addLiquidity: "Get LP",
    liquidate: "Liquidation",
  },
  multiply: { multiply: "Loop", deleverage: "Deleverage", close: "Close" },
  umbrella: { stake: "Stake", unstake: "Unstake", claim: "Claim", startCooldown: "Cooldown", withdraw: "Withdraw" },
  rewards: { claim: "Claim", redeem: "Redeem" },
  onboarding: { starterAssetGrant: "Grant" },
}

/**
 * The engine's product and kind of a stored row. A row of the Sandbox's own log (`sandboxActivity`: Umbrella's mirror,
 * the starter grant) carries no product; its kind says it ("umbrella_stake").
 */
function productAndKind(row: SandboxReceiptRow): { product: string; kind: string } {
  const kind = row.kind ?? ""
  if (row.product) return { product: row.product, kind }
  if (kind.startsWith("umbrella_")) return { product: "umbrella", kind: kind.slice("umbrella_".length) }
  return { product: "onboarding", kind }
}

function capitalize(kind: string) {
  return kind ? `${kind.charAt(0).toUpperCase()}${kind.slice(1)}` : "Transaction"
}

export function receiptVerb(product: string, kind: string) {
  return VERBS[product]?.[kind] ?? capitalize(kind)
}

/** A legacy borrow or repay row stored no asset: its debt token is the market slug's last part. */
export function inferLegacyDebtAssetId(receipt: { product?: string; kind?: string; marketSlug?: string | null }) {
  if (receipt.product !== "borrow" || (receipt.kind !== "borrow" && receipt.kind !== "repay")) return undefined
  const token = receipt.marketSlug?.split("-").at(-1)?.trim()
  return token || undefined
}

/** A symbol as the icon registry spells it ("cbbtc" → "cbBTC"), when it has a logo. */
function logoSymbol(candidate: string | null | undefined): string | undefined {
  if (!candidate) return undefined
  const base = candidate.split(":").at(-1)!.split("--")[0]!
  const meta = getTokenIconMeta(base)
  return meta.iconUrl ? meta.symbol : undefined
}

/**
 * The row's icons as its Activity row draws them (`inferActivityTokenSymbols` / `inferActivityTokenSymbol`): a pool or
 * Loop row shows its two tokens, any other row its token. A debt move prefers its stored asset.
 */
function receiptIcons(row: SandboxReceiptRow, product: string, kind: string): { symbol: string; pairSymbol?: string } {
  const [activity] = mapSandboxActivityRows([
    {
      id: row.syntheticTxHash,
      product,
      kind,
      status: "success",
      amountUsd: row.amountUsd,
      marketSlug:
        product === "swap" && row.swapInputSymbol ? row.swapInputSymbol.toLowerCase() : (row.marketSlug ?? row.assetId ?? null),
      hash: row.syntheticTxHash,
      at: row.at,
    },
  ])
  const pair = activity ? inferActivityTokenSymbols(activity) : null
  if (pair) return { symbol: pair[0], pairSymbol: pair[1] }
  const asset = logoSymbol(row.assetId ?? inferLegacyDebtAssetId({ product, kind, marketSlug: row.marketSlug }))
  if (asset) return { symbol: asset }
  if (activity) return { symbol: inferActivityTokenSymbol(activity) }
  return { symbol: logoSymbol(row.marketSlug) ?? "" }
}

/**
 * The tokens a stored row moved: the amount the action stored, else its dollars at today's price (an older row). Null
 * when neither is known. The number itself, never read back from a printed label: a label is written in the reader's
 * language ("54.610,79 USDT" in German), and reading it as English made a receipt's sent amount and fee 1,000× off
 * (re-check 23 Dec, L2).
 */
function storedTokenAmount(row: SandboxReceiptRow, symbol: string, priceOf: PriceOf | undefined): number | null {
  if (!symbol) return null
  if (typeof row.tokenAmount === "number" && row.tokenAmount > 0) return row.tokenAmount
  const price = priceOf?.(symbol)
  if (price && Number.isFinite(price) && price > 0) return Math.abs(row.amountUsd) / price
  return null
}

/**
 * The Avana fee action each stored kind was charged as, the one its review quoted and the ledger took
 * (sandbox-tx/persistence.ts, the Umbrella session's `UMBRELLA_SESSION_FEE_ACTION`). A kind with none moved no fee: a
 * cooldown, a slash, a points claim or redemption, a Lend reward claim, Get LP, a keeper liquidation, the starter grant.
 */
const STORED_FEE_ACTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  lend: { deposit: "supply", withdraw: "withdraw" },
  borrow: { deposit: "pledge", withdraw: "withdrawCollateral", claim: "claimFees", borrow: "borrow", repay: "repay" },
  multiply: { multiply: "loop", deleverage: "deleverage", close: "close" },
  umbrella: { stake: "stake", unstake: "unstake", claim: "claimRewards" },
}

export function storedFeeAction(product: string, kind: string): string | null {
  return STORED_FEE_ACTIONS[product]?.[kind] ?? null
}

/**
 * Which way a stored action moved the wallet, as its own receipt states it: a token sent or received (the fee on top of
 * a send, out of a receipt), the pool's LP sent or received, a fee claim's dollars received. Absent: the action moved
 * nothing in or out of the wallet (a cooldown, a slash, a keeper liquidation).
 */
const WALLET_DIRECTION: Readonly<Record<string, Readonly<Record<string, "sends" | "receives" | "lpSent" | "lpReceived" | "usdReceived">>>> = {
  lend: { deposit: "sends", withdraw: "receives", claim: "receives" },
  borrow: { deposit: "lpSent", withdraw: "lpReceived", addLiquidity: "lpReceived", claim: "usdReceived", borrow: "receives", repay: "sends" },
  umbrella: { stake: "sends", unstake: "receives", claim: "receives" },
  rewards: { claim: "receives" },
  onboarding: { starterAssetGrant: "receives" },
}

/** The wallet and fee rows of a stored action, as its action's own receipt read them. */
function storedFlow(
  product: string,
  kind: string,
  symbol: string,
  amountLabel: string,
  /** The token amount behind `amountLabel`, when the label states tokens. */
  tokenAmount: number | null,
  usd: number,
  pairLabel: string | null,
) {
  const action = storedFeeAction(product, kind)
  const feeUsd = action && usd > 0 ? frontendFeeUsd(action, usd) : 0
  const fee = { platformFeeUsd: feeUsd }
  const direction = WALLET_DIRECTION[product]?.[kind]
  if (!direction) return fee
  if (direction === "lpSent" || direction === "lpReceived") {
    if (!pairLabel) return fee
    // The pool's LP and what it was worth, with the fee on its value in dollars (the token it left in is not stored).
    const { walletSends, walletReceives } = walletFlowUi(
      direction === "lpSent" ? { lpSent: pairLabel, lpSentUsd: usd } : { lpReceived: pairLabel, lpReceivedUsd: usd },
    )
    return { ...fee, ...(walletSends ? { walletSends } : {}), ...(walletReceives ? { walletReceives } : {}) }
  }
  // A fee claim comes back in the pool's tokens, less the fee taken from each (claim-fees-preview-mapper).
  if (direction === "usdReceived") {
    return usd > 0 ? { ...fee, walletReceives: formatActionUsd(Math.max(0, usd - feeUsd), { exact: true }) } : fee
  }
  // Points come in as counted, no fee on them.
  if (product === "rewards") return { ...fee, walletReceives: amountLabel }
  const amount = tokenAmount ?? 0
  if (!symbol || !(amount > 0) || !(usd > 0)) return fee
  const moved = { symbol, amount, usd }
  const fees = [{ symbol, amount: (feeUsd * amount) / usd, usd: feeUsd }]
  const { walletSends, walletReceives, platformFeeTokens } = walletFlowUi(
    direction === "sends" ? { sends: [moved], fees } : { receives: [moved], fees },
  )
  return {
    ...fee,
    ...(platformFeeTokens ? { platformFeeTokens } : {}),
    ...(walletSends ? { walletSends } : {}),
    ...(walletReceives ? { walletReceives } : {}),
  }
}

/**
 * Shared swap receipt, so the swap session's own record and the stored row read the same as the swap page's receipt:
 * "Swap successful", "2,500 USDC swapped for 2,497.1 USDT.", Sold and Received.
 */
function buildSwapReceiptData(input: {
  inputSymbol: string
  outputSymbol: string
  inputAmount: number
  outputAmount: number
  amountUsd: number
  hash: string
  dateMs: number
  succeeded: boolean
  failureReason?: string
  provider?: string | null
  quoteId?: string
}): TransactionReceiptData {
  const sold = tokenFigure(input.inputAmount, input.inputSymbol)
  const received = tokenFigure(input.outputAmount, input.outputSymbol)
  return {
    ...(input.succeeded ? {} : { tone: "failed" as const, statusLabel: "Failed" }),
    title: input.succeeded ? "Swap successful" : "Swap",
    ...(input.succeeded ? {} : { description: input.failureReason ?? "Swap did not complete." }),
    symbol: input.inputSymbol,
    amountRowLabel: "Sold",
    amountLabel: sold,
    amountUsd: input.amountUsd,
    rateLabel: "Received",
    rateValue: received,
    marketValue: input.provider ?? null,
    platformFeeUsd: frontendFeeUsd("swap", input.amountUsd),
    block: syntheticBlockFromTime(input.dateMs),
    dateMs: input.dateMs,
    hash: input.hash,
    quoteId: input.quoteId,
    compact: true,
  }
}

/** A leverage a receipt can state: a finite multiple of at least 1. */
const isLeverage = (value: number | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 1

/**
 * Map a stored Sandbox transaction to the receipt its action showed. `priceOf` turns a dollar amount into tokens.
 */
export function storedReceiptData(
  receipt: SandboxReceiptRow,
  priceOf?: PriceOf,
): TransactionReceiptData {
  const hash = receipt.syntheticTxHash
  const { product, kind } = productAndKind(receipt)
  if (product === "swap") {
    return buildSwapReceiptData({
      inputSymbol: receipt.swapInputSymbol ?? "Asset",
      outputSymbol: receipt.swapOutputSymbol ?? "Asset",
      inputAmount: receipt.swapInputAmount ?? 0,
      outputAmount: receipt.swapOutputAmount ?? 0,
      amountUsd: receipt.amountUsd,
      hash,
      dateMs: receipt.at,
      succeeded: receipt.status !== "failed",
      provider: receipt.swapProvider,
      quoteId: receipt.swapQuoteId,
    })
  }

  const verb = receiptVerb(product, kind)
  const { symbol, pairSymbol } = receiptIcons(receipt, product, kind)
  const pairLabel = pairSymbol ? `${symbol} / ${pairSymbol}` : null
  const usd = Math.abs(receipt.amountUsd)
  const failed = receipt.status === "failed"
  const common = {
    ...(failed ? { tone: "failed" as const, statusLabel: "Failed" } : {}),
    title: failed ? verb : kind === "startCooldown" ? "Cooldown started" : `${verb} successful`,
    symbol,
    ...(pairSymbol ? { pairSymbol } : {}),
    amountRowLabel: verb,
    amountUsd: usd,
    marketValue: pairLabel,
    platformFeeUsd: null as number | null,
    block: syntheticBlockFromTime(receipt.at),
    dateMs: receipt.at,
    hash,
    compact: true,
  } satisfies Partial<TransactionReceiptData>

  // A Loop reads as the Loop page's receipt: its pool, the leverage it runs at, the debt it took, or that it closed, and
  // when (review, 22 Dec: a Loop receipt read only "Loop $20,051.59" and its fee).
  if (product === "multiply") {
    const before = receipt.multiplierBefore
    // A first loop on the market (no leverage before it).
    const opened = kind === "multiply" && !(isLeverage(before) && before > 1)
    // The leverage the action stored (starter loops store theirs since R2#21). A row without one states neither
    // leverage nor debt: the position's leverage of today is not what this action did.
    const leverage = isLeverage(receipt.multiplierAfter) ? receipt.multiplierAfter : undefined
    // A loop opened on a deposit borrows the deposit × (leverage − 1), at the leverage the row states (a position's
    // leverage drifts with prices: 1.5007× still reads, and borrowed, as 1.50×).
    const debtUsd = opened && isLeverage(leverage) ? usd * (Math.round(leverage * 100) / 100 - 1) : null
    // The fee is on the debt the action moves (`sandboxLoopPlatformFee`): a loop's on what it borrows, a deleverage's on
    // what it repays (its amount), a close's on the debt it repaid, its equity × (leverage before − 1).
    const feeBasisUsd =
      debtUsd != null
        ? debtUsd
        : kind === "close" && isLeverage(before)
          ? usd * (Math.round(before * 100) / 100 - 1)
          : usd
    const feeAction = storedFeeAction(product, kind)
    const receiptRows = [
      ...(pairLabel ? [{ id: "pool", label: "Market", value: pairLabel }] : []),
      ...(debtUsd != null && debtUsd > 0 ? [{ id: "debt", label: "Debt", value: formatActionUsd(debtUsd, { exact: true }) }] : []),
      { id: "date", label: "Transaction date", value: formatDate(receipt.at, { dateStyle: "medium", timeStyle: "short" }) },
    ]
    return {
      ...common,
      amountRowLabel: kind === "deleverage" ? "Debt repaid" : verb,
      platformFeeUsd: feeAction && feeBasisUsd > 0 ? frontendFeeUsd(feeAction, feeBasisUsd) : 0,
      amountLabel: formatActionUsd(usd, { exact: true }),
      ...(kind !== "close" && isLeverage(leverage) ? { rateLabel: "Leverage", rateValue: formatMultiple(leverage) } : {}),
      ...(kind === "close" && pairLabel ? { walletReceives: `${pairLabel} LP` } : {}),
      receiptRows,
    }
  }

  // A redemption reads as the Redeem page's: the points spent, and the discount they bought until it ends.
  if (product === "rewards" && kind === "redeem") {
    const points = receipt.redeemPoints ?? usd
    const bps = receipt.redeemBps
    const until = receipt.redeemEndsAt ? formatDisplayDate(receipt.redeemEndsAt) : null
    return {
      ...common,
      symbol: "AVA",
      amountLabel: `${formatPointsValue(points)} AVA`,
      amountUsd: null,
      platformFeeUsd: null,
      ...(bps !== undefined ? { rateLabel: "Fee discount", rateValue: `${bps} bps off` } : {}),
      ...(until ? { receiptRows: [{ id: "valid-until", label: "Valid until", value: until }] } : {}),
    }
  }

  // Rewards pay out AVA, which the feed counts as such.
  // An LP moves in dollars (its pool is the market row and the two icons); a token in tokens when the amount is known.
  const tokenAmount = product === "rewards" || pairSymbol ? null : storedTokenAmount(receipt, symbol, priceOf)
  const amountLabel =
    product === "rewards"
      ? `${formatPointsValue(usd)} AVA`
      : tokenAmount != null
        ? tokenFigure(tokenAmount, symbol)
        : formatActionUsd(usd, { exact: true })
  return { ...common, amountLabel, ...storedFlow(product, kind, symbol, amountLabel, tokenAmount, usd, pairLabel) }
}

export function swapTransactionToReceiptData(transaction: SwapTransactionRecord): TransactionReceiptData {
  const inputAsset = getSwapAsset(transaction.inputAssetId)
  const outputAsset = getSwapAsset(transaction.outputAssetId)
  const hash = transaction.swapTransactionHash ?? transaction.approvalTransactionHash ?? transaction.id
  return buildSwapReceiptData({
    inputSymbol: inputAsset?.symbol ?? transaction.inputAssetId.toUpperCase(),
    outputSymbol: outputAsset?.symbol ?? transaction.outputAssetId.toUpperCase(),
    inputAmount: transaction.inputAmount,
    outputAmount: transaction.outputAmount,
    amountUsd: transaction.inputAmount * (inputAsset?.priceUsd ?? 0),
    hash,
    dateMs: transaction.confirmedAt ?? transaction.createdAt,
    succeeded: transaction.status === "confirmed",
    failureReason: transaction.failureReason,
    provider: transaction.provider,
    quoteId: transaction.quoteId,
  })
}
