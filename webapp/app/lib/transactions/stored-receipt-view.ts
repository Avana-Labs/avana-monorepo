import type { TransactionReceiptData } from "@/app/components/action-page/transaction-receipt"
import { inferActivityTokenSymbol, inferActivityTokenSymbols } from "@/app/dashboard/recent-activity"
import { formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatBorrowPairLabel } from "@/app/lib/borrow-market-rows"
import { syntheticBlockFromTime } from "@/app/lib/action-system/synthetic-receipt"
import { tokenFigure, walletFlowUi } from "@/app/lib/action-system/wallet-flow"
import { frontendFeeUsd } from "@/app/lib/fees/front-end-fee"
import { formatDate, formatDisplayDate, formatMultiple, formatPointsValue } from "@/app/lib/format"
import { mapSandboxActivityRows } from "@/app/lib/sandbox-mode/sandbox-activity"
import type { SwapTransactionRecord } from "@/app/lib/swap-system/quote-types"
import { getSwapAsset } from "@/app/lib/swap-system/catalog"
import { getTokenIconMeta } from "@/app/lib/token-icons"

/** The receipt of a stored Sandbox transaction, rebuilt in the layout every action ends on (`ActionSuccessStage`): one small receipt reading "<Verb> successful", the action's token (a pool's or a Loop's two tokens), the amount row, the rate row where the action has one, and the hash. */

export type SandboxReceiptRow = {
  at: number
  syntheticTxHash: string
  amountUsd: number
  product?: string
  kind?: string
  status?: string
  marketSlug?: string | null
  assetId?: string | null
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
  redeemPoints?: number
  redeemBps?: number
  redeemEndsAt?: number
}

type PriceOf = (symbol: string) => number | undefined

const VERBS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  swap: { swap: "Swap" },
  lend: { deposit: "Deposit", withdraw: "Withdraw", claim: "Claim" },
  borrow: {
    deposit: "Pledge",
    withdraw: "Remove",
    claim: "Collect fees",
    borrow: "Borrow",
    repay: "Repay",
    addLiquidity: "Get LP",
    liquidate: "Liquidation",
  },
  multiply: { multiply: "Leverage", deleverage: "Deleverage", close: "Close", liquidate: "Liquidation" },
  umbrella: { stake: "Stake", unstake: "Unstake", claim: "Claim", startCooldown: "Cooldown", withdraw: "Withdraw" },
  rewards: { claim: "Claim", redeem: "Redeem" },
  onboarding: { starterAssetGrant: "Grant" },
}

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

export function inferLegacyDebtAssetId(receipt: { product?: string; kind?: string; marketSlug?: string | null }) {
  if (receipt.product !== "borrow" || (receipt.kind !== "borrow" && receipt.kind !== "repay")) return undefined
  const token = receipt.marketSlug?.split("-").at(-1)?.trim()
  return token || undefined
}

function logoSymbol(candidate: string | null | undefined): string | undefined {
  if (!candidate) return undefined
  const base = candidate.split(":").at(-1)!.split("--")[0]!
  const meta = getTokenIconMeta(base)
  return meta.iconUrl ? meta.symbol : undefined
}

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

/** The number itself, never read back from a printed label: a label is written in the reader's language ("54.610,79 USDT" in German), and reading it as English made a receipt's sent amount and fee 1,000× off. */
function storedTokenAmount(row: SandboxReceiptRow, symbol: string, priceOf: PriceOf | undefined): number | null {
  if (!symbol) return null
  if (typeof row.tokenAmount === "number" && row.tokenAmount > 0) return row.tokenAmount
  const price = priceOf?.(symbol)
  if (price && Number.isFinite(price) && price > 0) return Math.abs(row.amountUsd) / price
  return null
}

/** A kind with none moved no fee: a cooldown, a slash, a points claim or redemption, a Lend reward claim, Get LP, a keeper liquidation, the starter grant. */
const STORED_FEE_ACTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  lend: { deposit: "supply", withdraw: "withdraw" },
  borrow: { deposit: "pledge", withdraw: "withdrawCollateral", claim: "claimFees", borrow: "borrow", repay: "repay" },
  multiply: { multiply: "loop", deleverage: "deleverage", close: "close" },
  umbrella: { stake: "stake", unstake: "unstake", claim: "claimRewards" },
}

export function storedFeeAction(product: string, kind: string): string | null {
  return STORED_FEE_ACTIONS[product]?.[kind] ?? null
}

/** Absent: the action moved nothing in or out of the wallet (a cooldown, a slash, a keeper liquidation). */
const WALLET_DIRECTION: Readonly<Record<string, Readonly<Record<string, "sends" | "receives" | "lpSent" | "lpReceived" | "usdReceived">>>> = {
  lend: { deposit: "sends", withdraw: "receives", claim: "receives" },
  borrow: { deposit: "lpSent", withdraw: "lpReceived", addLiquidity: "lpReceived", claim: "usdReceived", borrow: "receives", repay: "sends" },
  umbrella: { stake: "sends", unstake: "receives", claim: "receives" },
  rewards: { claim: "receives" },
  onboarding: { starterAssetGrant: "receives" },
}

function storedFlow(
  product: string,
  kind: string,
  symbol: string,
  amountLabel: string,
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
    const { walletSends, walletReceives } = walletFlowUi(
      direction === "lpSent" ? { lpSent: pairLabel, lpSentUsd: usd } : { lpReceived: pairLabel, lpReceivedUsd: usd },
    )
    return { ...fee, ...(walletSends ? { walletSends } : {}), ...(walletReceives ? { walletReceives } : {}) }
  }
  if (direction === "usdReceived") {
    return usd > 0 ? { ...fee, walletReceives: formatActionUsd(Math.max(0, usd - feeUsd), { exact: true }) } : fee
  }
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

/** Shared swap receipt, so the swap session's own record and the stored row read the same as the swap page's receipt: "Swap successful", "2,500 USDC swapped for 2,497.1 USDT.", Sold and Received. */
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

const isLeverage = (value: number | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 1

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
  // The pair as the Activity list names it ("WETH / GHO", never "ETH / GHO").
  const pairLabel = pairSymbol ? formatBorrowPairLabel({ name: `${symbol} / ${pairSymbol}` }) : null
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

  if (product === "multiply") {
    const before = receipt.multiplierBefore
    const opened = kind === "multiply" && !(isLeverage(before) && before > 1)
    const leverage = isLeverage(receipt.multiplierAfter) ? receipt.multiplierAfter : undefined
    const debtUsd = opened && isLeverage(leverage) ? usd * (Math.round(leverage * 100) / 100 - 1) : null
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
      // Never "Leverage" twice: the Leverage row is the multiple. A new position's amount is the collateral put in; a
      // change to an open one is collateral or debt added, which the stored row does not tell apart.
      amountRowLabel: kind === "deleverage" ? "Debt repaid" : kind === "multiply" ? (opened ? "Collateral" : "Amount") : verb,
      platformFeeUsd: feeAction && feeBasisUsd > 0 ? frontendFeeUsd(feeAction, feeBasisUsd) : 0,
      amountLabel: formatActionUsd(usd, { exact: true }),
      ...(kind !== "close" && isLeverage(leverage) ? { rateLabel: "Leverage", rateValue: formatMultiple(leverage) } : {}),
      ...(kind === "close" && pairLabel ? { walletReceives: `${pairLabel} LP` } : {}),
      receiptRows,
    }
  }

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
