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

/** "1,000.00 USDC" when the token amount is known (stored, or at today's price), else the dollars ("$1,000.00"). */
function tokenAmountLabel(row: SandboxReceiptRow, symbol: string, priceOf: PriceOf | undefined) {
  const usd = Math.abs(row.amountUsd)
  if (symbol && typeof row.tokenAmount === "number" && row.tokenAmount > 0) return tokenFigure(row.tokenAmount, symbol)
  const price = symbol ? priceOf?.(symbol) : undefined
  if (symbol && price && Number.isFinite(price) && price > 0) return tokenFigure(usd / price, symbol)
  return formatActionUsd(usd, { exact: true })
}

/** The wallet rows of a stored action in one token ("1,000 DAI"), or of a pledge; none where the amount is in dollars. */
function storedFlow(kind: string, symbol: string, amountLabel: string, usd: number, pairLabel: string | null) {
  const feeUsd = frontendFeeUsd(kind === "deposit" && !pairLabel ? "supply" : kind, usd)
  if (pairLabel) return kind === "deposit" ? { walletSends: `${pairLabel} LP` } : {}
  const amount = Number(amountLabel.split(" ")[0]?.replaceAll(",", ""))
  if (!symbol || !amountLabel.endsWith(` ${symbol}`) || !(amount > 0) || !(usd > 0)) return {}
  const moved = { symbol, amount, usd }
  const fees = [{ symbol, amount: (feeUsd * amount) / usd, usd: feeUsd }]
  const { walletSends, walletReceives, platformFeeTokens } = walletFlowUi(
    kind === "deposit" || kind === "repay" || kind === "stake" ? { sends: [moved], fees } : { receives: [moved], fees },
  )
  return {
    platformFeeUsd: feeUsd,
    ...(platformFeeTokens ? { platformFeeTokens } : {}),
    ...(walletSends ? { walletSends } : {}),
    ...(walletReceives ? { walletReceives } : {}),
  }
}

/** The front-end fee action of a stored transaction (a Sandbox Multiply is a Loop). */
function feeAction(kind: string | undefined) {
  return kind === "multiply" ? "loop" : (kind ?? "")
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

/** What the receipt page knows beside the stored row. */
export type StoredReceiptContext = {
  /**
   * The leverage the wallet's loop on a market runs at now: a starter loop's row stored none (it opened at it), so its
   * receipt reads it from the position.
   */
  loopLeverageOf?: (marketSlug: string) => number | undefined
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
  context: StoredReceiptContext = {},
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
    platformFeeUsd: frontendFeeUsd(feeAction(kind), usd),
    block: syntheticBlockFromTime(receipt.at),
    dateMs: receipt.at,
    hash,
    compact: true,
  } satisfies Partial<TransactionReceiptData>

  // A Loop reads as the Loop page's receipt: its pool, the leverage it runs at, the debt it took, or that it closed, and
  // when (review, 22 Dec: a Loop receipt read only "Loop $20,051.59" and its fee).
  if (product === "multiply") {
    const before = receipt.multiplierBefore
    // A first loop on the market (no leverage before it) stored none when it was a starter loop: it runs at its
    // position's leverage since.
    const opened = kind === "multiply" && !(isLeverage(before) && before > 1)
    const leverage = isLeverage(receipt.multiplierAfter)
      ? receipt.multiplierAfter
      : opened && receipt.marketSlug
        ? context.loopLeverageOf?.(receipt.marketSlug)
        : undefined
    // A loop opened on a deposit borrows the deposit × (leverage − 1), at the leverage the row states (a position's
    // leverage drifts with prices: 1.5007× still reads, and borrowed, as 1.50×).
    const debtUsd = opened && isLeverage(leverage) ? usd * (Math.round(leverage * 100) / 100 - 1) : null
    const receiptRows = [
      ...(pairLabel ? [{ id: "pool", label: "Market", value: pairLabel }] : []),
      ...(debtUsd != null && debtUsd > 0 ? [{ id: "debt", label: "Debt", value: formatActionUsd(debtUsd, { exact: true }) }] : []),
      { id: "date", label: "Transaction date", value: formatDate(receipt.at, { dateStyle: "medium", timeStyle: "short" }) },
    ]
    return {
      ...common,
      amountRowLabel: kind === "deleverage" ? "Debt repaid" : verb,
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
  const amountLabel =
    product === "rewards"
      ? `${formatPointsValue(usd)} AVA`
      : pairSymbol
        ? // An LP moved in dollars: its pool is the market row and the two icons.
          formatActionUsd(usd, { exact: true })
        : tokenAmountLabel(receipt, symbol, priceOf)
  return { ...common, amountLabel, ...storedFlow(kind, symbol, amountLabel, usd, pairLabel) }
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
