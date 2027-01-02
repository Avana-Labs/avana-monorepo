"use client"

import { cn } from "@/lib/utils"
import { useKeptDraft } from "@/app/lib/action-system/use-kept-draft"
import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import type { ReactNode } from "react"

import { usePreloadActionStages } from "@/app/lib/action-system/preload-action-stages"
import { cutDecimals, localizeDecimalInput, maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { useAmountInput } from "@/app/components/action-page/use-amount-input"
import { frontendFeeBps } from "@/app/lib/fees/front-end-fee"
import { actionVerbLabel } from "@/app/lib/action-system/main-button"
import { formatActionAmount } from "@/app/lib/action-system/formatters"
import { effectiveSlippageBps, useAppSettings } from "@/app/lib/settings/app-settings"
import { DEFAULT_SELL_ASSET_ID, defaultSellAssetId } from "@/app/lib/swap-system/default-sell-asset"
import { TRANSACT_ACCESS_HREF, useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"

import { useCallback, useEffect, useMemo, useState, useRef } from "react"
import { useFittedAmount } from "@/app/components/action-page/use-fitted-amount"
import { SwapAssetIcon } from "@/app/actions/swap/swap-asset-icon"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { PercentChips, QuickPickIcons, fractionAmount } from "@/app/components/action-page/field-quick-chips"
import { quickPickAssets } from "@/app/lib/swap-system/quick-picks"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { sendsTransaction, useEthShortfall, useLiveGasUnits, useNetworkCostLabel } from "@/app/lib/action-system/network-cost"
import { useSwapWalletSteps } from "@/app/lib/swap-system/use-swap-wallet-steps"
import {
  NATIVE_GAS_RESERVE_ETH,
  SWAP_ASSETS,
  SWAP_CHAIN_ID,
  getMaxSwapInputAmount,
  getMaxSwapInputText,
  sandboxSoldText,
  swapQuoteAmount,
  validateSwapInputAmount,
} from "@/app/lib/swap-system"
import { shownPriceImpactPct } from "@/app/lib/swap-system/providers/cow-swap"
import { swapSuccessMetrics } from "@/app/lib/swap-system/swap-receipt"
import { useSwapSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { actionOfHref, type ActionPreviewUi, type ActionStage, type ActionSuccessUi } from "@/app/lib/action-system/contracts"
import type { SwapQuote } from "@/app/lib/swap-system"
import { swapQuoteKey } from "@/app/lib/swap-system/quote-types"
import {
  HIGH_PRICE_IMPACT_PCT,
  needsImpactConsent,
  impactPctLabel,
  quoteStateOf,
  slippageValueLabel,
  swapButtonState,
  pairSwapFeeBps,
  swapBuyValueUsd,
  swapFeeFigures,
  swapFeeLabel,
  swapFeeUsd,
  swapNetworkCostLabel,
  swapRestrictionLabel,
  type SwapQuoteState,
} from "@/app/lib/swap-system/swap-labels"
import { ActionCostLine, SwapQuoteSummary } from "@/app/components/action-page/action-metrics"
import { RestingCostLine } from "@/app/components/action-page/action-cost-line"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import { useSteadySwapDisplay } from "@/app/lib/swap-system/use-steady-swap-display"
import { formatQuoteAmount, formatTokenAmount, fixedDigits } from "@/app/lib/format"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"
import { isStillPending } from "@/app/lib/routers/send-messages"
import { isWalletCancel } from "@/app/lib/routers/user-rejection"





// Drawn in place once downloaded: never suspends the form to its page's loading stand-in.
const SwapAssetPickerDialog = preloadedComponent(
  () => import("./swap-asset-picker-dialog").then((mod) => mod.SwapAssetPickerDialog),
  () => null,
)

type SwapPageClientProps = {
  initialFrom?: string
  initialTo?: string
  returnHref?: string
  initialAmount?: string
  embedded?: boolean
}

function fallbackOutput(inputAssetId: string) {
  return inputAssetId === "usdc" ? "eth" : "usdc"
}

function isSwappableAsset(assetId: string) {
  return SWAP_ASSETS.some((asset) => asset.id === assetId && asset.isSwapEnabled && !asset.isLpToken)
}

function initialAssets(initialFrom?: string, initialTo?: string): { from: string | null; to: string } {
  if (initialTo) return { from: initialFrom && initialFrom !== initialTo ? initialFrom : null, to: initialTo }
  if (initialFrom) return { from: initialFrom, to: fallbackOutput(initialFrom) }
  return { from: DEFAULT_SELL_ASSET_ID, to: "" }
}

const formatAmount = (value: number) => formatTokenAmount(value)
// Sepolia keeps ETH for gas: it shows under "Your tokens" while held, never as a token to swap.
const NATIVE_ASSET_IDS = SWAP_ASSETS.filter((asset) => asset.isNative).map((asset) => asset.id)

/** The status line for an amount the swap rules reject (`SWAP_RESTRICTION_STATUS`), with its limit filled in. */
export function SwapPageClient({
  initialFrom,
  initialTo,
  returnHref = "/",
  initialAmount,
  embedded = false,
}: SwapPageClientProps) {
  usePreloadActionStages()
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const swap = useSwapSessionContext()
  const networkGuard = useActionNetworkGuard()
  const canonicalPriceFor = useCanonicalPriceFor()
  const swappableAssets = SWAP_ASSETS.filter((asset) => asset.isSwapEnabled && !asset.isLpToken)
  const networkMode = useNetworkMode()
  const noEthSells = networkMode === "ethereum-sepolia"
  const sellableAssets = !noEthSells ? swappableAssets : swappableAssets.filter((asset) => !asset.isNative)
  const [initial] = useState(() => initialAssets(initialFrom, initialTo))
  // The Sell token the user picked (or the page named). Until then Sell follows `defaultSellAssetId`, which never repeats the Buy token and settles on the wallet's tokens once its balances load.
  const [pickedInputAssetId, setPickedInputAssetId] = useKeptDraft<string | null>(`swap:${initialFrom ?? ""}:${initialTo ?? ""}:sell`, initial.from)
  const [outputAssetId, setOutputAssetId] = useKeptDraft(`swap:${initialFrom ?? ""}:${initialTo ?? ""}:buy`, initial.to)
  const defaultInputAssetId = useMemo(
    () =>
      outputAssetId
        ? defaultSellAssetId(outputAssetId, swap.walletBalances, {
            swappable: isSwappableAsset,
            valueUsd: (assetId, held) => {
              const asset = SWAP_ASSETS.find((item) => item.id === assetId)
              const price = asset ? canonicalPriceFor(asset.symbol) : null
              return price == null ? Number.NaN : held * price
            },
          })
        : DEFAULT_SELL_ASSET_ID,
    [canonicalPriceFor, outputAssetId, swap.walletBalances],
  )
  const chosenInputAssetId = pickedInputAssetId ?? defaultInputAssetId
  const inputAssetId = noEthSells && SWAP_ASSETS.find((a) => a.id === chosenInputAssetId)?.isNative ? (outputAssetId === "usdc" ? "usdt" : "usdc") : chosenInputAssetId
  const [amount, setAmount] = useKeptDraft(`swap:${initialFrom ?? ""}:${initialTo ?? ""}:amount`, () => (initialAmount && /^\d*\.?\d+$/.test(initialAmount) ? initialAmount : ""))
  const keepSellAsset = () => setPickedInputAssetId((current) => current ?? inputAssetId)
  // Max slippage comes from Settings in the header only (no gear in the form): the value set there, or Auto.
  const appSettings = useAppSettings()
  const slippageBps = effectiveSlippageBps(appSettings)
  const autoSlippage = appSettings.slippageBps == null
  const [quoted, setQuoted] = useState<{ key: string; quote: SwapQuote } | null>(null)
  const [quoteState, setQuoteState] = useState<SwapQuoteState>("idle")
  // The failed quote's status ("unsupported", "expired", "error"), for the status line's reason.
  const [quoteRetry, setQuoteRetry] = useState(0)
  const [stage, setStage] = useActionStage<ActionStage>("configure")
  const [isPending, setIsPending] = useState(false)
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [pickerSide, setPickerSide] = useState<"input" | "output" | null>(null)
  const [shownSide, setShownSide] = useState<"input" | "output" | null>(null)
  if (pickerSide !== null && pickerSide !== shownSide) setShownSide(pickerSide)
  const pickerClosedAt = useRef(0)
  const [acceptedPriceImpact, setAcceptedPriceImpact] = useState(false)
  const [outcome, setOutcome] = useState<{ tone: "success" | "error"; message: string } | null>(null)

  const inputAsset = SWAP_ASSETS.find((asset) => asset.id === inputAssetId)
  const outputAsset = SWAP_ASSETS.find((asset) => asset.id === outputAssetId)
  // No live price: unpriced (NaN, which the currency formatters show as "—"), never the catalog's placeholder 0.
  const inputPriceUsd = inputAsset ? (canonicalPriceFor(inputAsset.symbol) ?? Number.NaN) : Number.NaN
  const outputPriceUsd = outputAsset ? (canonicalPriceFor(outputAsset.symbol) ?? Number.NaN) : Number.NaN
  const inputBalance = inputAsset
    ? swap.walletBalances.find((balance) => balance.assetId === inputAsset.id && balance.sourceType === "wallet")
    : undefined
  const maxAmount = inputBalance
    ? getMaxSwapInputAmount(inputBalance, { originProduct: "wallet", chainId: SWAP_CHAIN_ID, outputAssetId })
    : 0
  // "Balance" is what the wallet holds (the figure Home shows); only Max keeps the ETH gas reserve back.
  const walletBalanceAmount = inputBalance?.amount ?? 0
  const soldText =
    networkMode === "sandbox" && inputBalance
      ? sandboxSoldText(
          amount,
          inputBalance,
          { originProduct: "wallet", chainId: SWAP_CHAIN_ID, outputAssetId },
          tokenInputDecimals(inputPriceUsd, inputAsset?.decimals),
        )
      : amount
  const validation = useMemo(
    () =>
      inputBalance
        ? validateSwapInputAmount({
            amountText: soldText,
            balance: inputBalance,
            context: { originProduct: "wallet", chainId: SWAP_CHAIN_ID, outputAssetId },
          })
        : ({ valid: false, reason: "insufficient_balance", amount: null, maxAmount: 0 } as const),
    [inputBalance, outputAssetId, soldText],
  )
  const quoteAmount = swapQuoteAmount(soldText)
  // The quote the inputs on screen ask for: a quote for another amount, pair or slippage is never shown or sent.
  const requestKey =
    inputAssetId && outputAssetId && quoteAmount !== null
      ? swapQuoteKey({
          chainId: SWAP_CHAIN_ID,
          inputAssetId,
          outputAssetId,
          inputAmount: quoteAmount,
          slippageBps,
          autoSlippage,
        })
      : null
  const quote = quoted && quoted.key === requestKey ? quoted.quote : null
  const walletSteps = useSwapWalletSteps(swap, quote)
  // The gas the review reads for this quote's calls, live and shared with it, so the form and the review show one estimate.
  const estimateNetworkGas = swap.estimateNetworkGas
  const liveGas = useMemo(() => (quote ? () => estimateNetworkGas(quote) : undefined), [estimateNetworkGas, quote])
  const liveGasUnits = useLiveGasUnits(liveGas)
  const gasCostLabel = useNetworkCostLabel("swap", { walletSteps, liveGasUnits })
  // Too little ETH for the swap's gas (plus the ETH it sells): the button reads "Insufficient ETH" and opens no wallet.
  const swapEthValue = inputAsset?.isNative && quoteAmount !== null ? quoteAmount : 0
  const gasShort = useEthShortfall(quote && sendsTransaction(walletSteps) ? "swap" : undefined, { walletSteps, ethValue: swapEthValue, liveGasUnits })
  const priceImpactPct = quote ? shownPriceImpactPct(quote, inputPriceUsd, outputPriceUsd) : 0
  const approvalRequired =
    validation.valid && inputAsset ? swap.requiresApproval(inputAsset.id, validation.amount) : false
  const getQuote = swap.getQuote
  useEffect(() => {
    if (!inputAssetId || !outputAssetId || quoteAmount === null) {
      setQuoted(null)
      setQuoteState("idle")
      return
    }

    let cancelled = false
    const request = {
      chainId: SWAP_CHAIN_ID,
      inputAssetId,
      outputAssetId,
      inputAmount: quoteAmount,
      slippageBps,
      autoSlippage,
    }
    setQuoted(null)
    setQuoteState("loading")

    const timeout = window.setTimeout(() => {
      void getQuote(request)
        .then((nextQuote) => {
          if (cancelled) return
          if (nextQuote.status === "valid") setQuoted({ key: swapQuoteKey(request), quote: nextQuote })
          setQuoteState(quoteStateOf(nextQuote.status))
        })
        .catch(() => {
          if (cancelled) return
          setQuoteState("error")
        })
    }, 250)

    return () => {
      cancelled = true
      window.clearTimeout(timeout)
    }
  }, [autoSlippage, getQuote, inputAssetId, outputAssetId, quoteAmount, quoteRetry, slippageBps])

  useEffect(() => {
    setOutcome(null)
    setAcceptedPriceImpact(false)
    // Max slippage can change in the header's Settings while the review is open: that drops the reviewed quote, so the form comes back and quotes again, and a minimum the user did not review is never signed.
    setStage((current) => (current === "error" || current === "review" ? "configure" : current))
  }, [amount, autoSlippage, inputAssetId, outputAssetId, slippageBps])

  const previewUi = useMemo<ActionPreviewUi | null>(() => {
    if (!quote || !validation.valid || !inputAsset || !outputAsset) return null
    return {
      allowed: true,
      quoteId: quote.id,
      amountLabel: `${amount} ${inputAsset.symbol}`,
      amountTitle: t("Sell"),
      amountValue: amount,
      assetLabel: inputAsset.symbol,
      assetSymbol: inputAsset.symbol,
      amountUsd: validation.amount * inputPriceUsd,
      amountUsdLabel: exact(validation.amount * inputPriceUsd),
      rateLabel: t("Exchange rate"),
      rateValue: `1 ${inputAsset.symbol} = ${formatQuoteAmount(quote.exchangeRate)} ${outputAsset.symbol}`,
      marketLabel: "",
      marketValue: "",
      balanceLabel: t("Wallet balance"),
      balanceValue: `${formatAmount(walletBalanceAmount)} ${inputAsset.symbol}`,
      maxAmount,
      // The review's key rows: Rate, Minimum received, Price impact, Provider and the fees; the market and the rest open under "Show more".
      metrics: [
        {
          id: "minimum-received",
          label: t("Minimum received"),
          value: `${formatQuoteAmount(quote.minimumOutputAmount)} ${outputAsset.symbol}`,
        },
        {
          id: "price-impact",
          label: t("Price impact"),
          // No price for a token: the impact is unknown, never "0.00%".
          value: priceImpactPct === null ? "—" : `${fixedDigits(priceImpactPct, 2)}%`,
          tone: priceImpactPct !== null && priceImpactPct >= HIGH_PRICE_IMPACT_PCT ? "danger" : "default",
        },
        { id: "provider", label: t("Provider"), value: quote.provider },
        // The slippage this quote's minimum uses: the Settings value, or on Auto the one the provider applied.
        {
          id: "max-slippage",
          label: t("Max slippage"),
          value: slippageValueLabel(quote.slippageBps, autoSlippage, t),
          priority: "detail",
        },
      ],
      platformFeeLabel: swapFeeLabel(
        quote,
        { symbol: inputAsset.symbol, priceUsd: inputPriceUsd },
        { symbol: outputAsset.symbol, priceUsd: outputPriceUsd },
      ),
      networkCostLabel: (() => {
        // A quote that states no cost (Uniswap on Sepolia) shows the chain's gas for a swap, as every action does.
        const stated = swapNetworkCostLabel(quote, inputPriceUsd, exact)
        return stated === "—" && gasCostLabel ? gasCostLabel : stated
      })(),
      risk: null,
      blockedReason: networkGuard.blockedReason,
      validationErrors: [],
      warnings: [],
      ...(walletSteps ? { walletSteps } : {}),
      // Keep the surfaced steps terse and standard — the same short vocabulary the other actions use — and drop the internal "refresh balances" step, which no other action exposes.
      executionSteps: [
        ...(approvalRequired ? [{ id: "approve", label: `Approve ${inputAsset.symbol}` }] : []),
        { id: "sign", label: t("Confirm in wallet") },
        { id: "submit", label: t("Submit") },
      ],
    }
  }, [
    amount,
    approvalRequired,
    autoSlippage,
    exact,
    inputAsset,
    inputPriceUsd,
    maxAmount,
    networkGuard.blockedReason,
    outputAsset,
    outputPriceUsd,
    priceImpactPct,
    quote,
    t,
    validation,
    walletBalanceAmount,
    walletSteps,
  ])

  const reviewBuy =
    quote && outputAsset
      ? {
          label: t("Buy"),
          amount: formatQuoteAmount(quote.estimatedOutputAmount),
          assetSymbol: outputAsset.symbol,
          approxUsdLabel: exact(swapBuyValueUsd(quote.estimatedOutputAmount, outputPriceUsd, quote.inputAmount, inputPriceUsd, quote.feeBps)),
        }
      : undefined

  const submitSwap = useCallback(async () => {
    if (!quote || !previewUi || !validation.valid || !inputAsset || !outputAsset || isPending) return
    if (networkGuard.isWrongNetwork && !(await networkGuard.switchToTarget())) return
    if (needsImpactConsent(priceImpactPct) && !acceptedPriceImpact) return
    setIsPending(true)
    setOutcome(null)
    try {
      let executionQuote = quote
      if (Date.now() >= quote.expiresAt) {
        const request = {
          chainId: SWAP_CHAIN_ID,
          inputAssetId,
          outputAssetId,
          inputAmount: validation.amount,
          slippageBps,
          autoSlippage,
        }
        const refreshedQuote = await getQuote(request)
        if (refreshedQuote.status !== "valid") throw new Error(t("Unable to refresh the expired quote."))
        const outputChanged =
          Math.abs(refreshedQuote.estimatedOutputAmount - quote.estimatedOutputAmount) /
            Math.max(quote.estimatedOutputAmount, Number.EPSILON) >
          0.005
        setQuoted({ key: swapQuoteKey(request), quote: refreshedQuote })
        executionQuote = refreshedQuote
        if (outputChanged) {
          setOutcome({ tone: "error", message: t("The quote changed. Review the updated amount before continuing.") })
          setStage("configure")
          return
        }
      }
      const result = await runActionSubmitFlow({
        simulated: true,
        needsAllowance: approvalRequired,
        // A CoW order is followed until it is filled, which can take longer than the default ceiling.
        timeoutMs: 0,
        onStage: setStage,
        execute: async (follow) => {
          if (approvalRequired) {
            const approval = await swap.approve(inputAsset.id, validation.amount)
            if (approval.status !== "approval_confirmed") {
              throw new Error(approval.failureReason ?? t("Approval failed."))
            }
          }
          const transaction = await swap.executeSwap(executionQuote, follow)
          return {
            transaction,
            receipt: {
              status: transaction.status === "confirmed" ? "success" : transaction.status,
              error: transaction.failureReason ?? null,
              hash: transaction.swapTransactionHash ?? null,
            },
          }
        },
      })
      if (result.receipt.status !== "success") throw new Error(result.receipt.error ?? t("Swap failed."))
      const received = result.transaction.outputAmount || executionQuote.estimatedOutputAmount
      setSuccessUi({
        quoteId: executionQuote.id,
        title: t("Swap successful"),
        receiptHash: result.receipt.hash,
        receiptChainId: SWAP_CHAIN_ID,
        metrics: swapSuccessMetrics(previewUi.metrics, result.transaction, t),
        // One small swap receipt: Sold, Received and the hash; no second rows card or barcode.
        compactReceipt: true,
        ...(actionOfHref(returnHref)?.product === "loop"
          ? { primaryCtaLabel: t("Back to Leverage"), primaryCtaHref: returnHref }
          : { primaryCtaLabel: t("View wallet"), primaryCtaHref: "/portfolio?tab=wallet" }),
        secondaryCtaLabel: t("Swap again"),
        receiptContext: {
          verb: t("Sold"),
          amountUsd: validation.amount * inputPriceUsd,
          amountLabel: `${formatQuoteAmount(validation.amount)} ${inputAsset.symbol}`,
          rateLabel: t("Received"),
          rateValue: `${formatQuoteAmount(received)} ${outputAsset.symbol}`,
          marketValue: executionQuote.provider,
          // Carry the real quote fee so the inline receipt matches the estimate and the permalink receipt instead of a hash-derived amount.
          platformFeeUsd: swapFeeUsd(executionQuote, inputPriceUsd, outputPriceUsd),
          platformFeeTokens: swapFeeFigures(
            executionQuote,
            { symbol: inputAsset.symbol, priceUsd: inputPriceUsd },
            { symbol: outputAsset.symbol, priceUsd: outputPriceUsd },
          ).platformFeeTokens,
        },
      })
      setStage("success")
    } catch (error) {
      if (isWalletCancel(error)) reportWalletCancelled(true)
      else reportActionFailure(error instanceof Error ? error.message : t("Swap failed."), { pending: isStillPending(error) })
      setStage("review")
    } finally {
      setIsPending(false)
    }
  }, [
    acceptedPriceImpact,
    amount,
    approvalRequired,
    autoSlippage,
    getQuote,
    inputAsset,
    inputAssetId,
    inputPriceUsd,
    isPending,
    outputAsset,
    outputAssetId,
    outputPriceUsd,
    previewUi,
    priceImpactPct,
    quote,
    returnHref,
    slippageBps,
    swap,
    t,
    validation,
    networkGuard.isWrongNetwork,
  ])

  const resetSwap = useCallback(() => {
    setAmount("")
    setQuoted(null)
    setSuccessUi(null)
    setOutcome(null)
    setStage("configure")
  }, [])

  const accessCta = useTransactAccessCta()
  // A guest has no wallet: no balance line at all, never "Balance: 0" (empty-states spec, section 5).
  const guest = useTransactAccess() === "guest"
  const accessLabel = accessCta.label
  // No quote for the amount: a transient failure ("Try again") or a pair no venue quotes. A guest's estimate needs both prices: without one Buy reads "Not available", never "0" for the amount typed.
  const unpricedForGuest =
    guest && Boolean(inputAssetId && outputAssetId) && Number(amount) > 0 && !(inputPriceUsd > 0 && outputPriceUsd > 0)
  const quoteFailed = quoteState === "error" || quoteState === "unsupported" || unpricedForGuest
  const swapFeeBps = pairSwapFeeBps(inputAsset?.symbol, outputAsset?.symbol, frontendFeeBps("swap"))
  // Buy and the quote line hold steady while the next quote loads: never "0", never a vanishing row.
  const steady = useSteadySwapDisplay({
    pairKey: inputAssetId && outputAssetId ? `${inputAssetId}>${outputAssetId}` : null,
    quoteAmount,
    quotedOutput: quote?.estimatedOutputAmount ?? null,
    quotedInput: quote ? quoteAmount : null,
    loading: quoteState === "loading",
    inputPriceUsd,
    outputPriceUsd,
    preview: previewUi,
    feeBps: swapFeeBps,
  })
  const steadyOutput = steady.outputAmount
  const fallbackConversion =
    inputAsset && outputAsset && quoteAmount !== null && quoteAmount > 0 && steadyOutput !== null && steadyOutput > 0
      ? `1 ${inputAsset.symbol} = ${formatQuoteAmount(steadyOutput / quoteAmount)} ${outputAsset.symbol}`
      : null
  // Never "Insufficient WBTC" while the balance is still being read: the button waits for it.
  const restriction =
    !guest &&
    swap.balancesLoaded && !validation.valid && inputAsset && validation.reason && validation.reason !== "invalid_amount"
      ? swapRestrictionLabel(validation.reason, inputAsset, t, formatAmount, NATIVE_GAS_RESERVE_ETH)
      : gasShort
        ? swapRestrictionLabel("insufficient_balance", { symbol: "ETH", minimumSwapAmount: 0, maximumSwapAmount: 0 }, t, formatAmount, NATIVE_GAS_RESERVE_ETH)
        : null
  const buttonState = swapButtonState({
    access: accessLabel ? { label: accessLabel, href: TRANSACT_ACCESS_HREF, onClick: accessCta.onClick } : null,
    wrongNetwork: null,
    working: isPending,
    swapsAvailable: swap.swapsAvailable,
    hasInput: Boolean(inputAsset),
    hasOutput: Boolean(outputAsset),
    onSelectToken: () => setPickerSide(outputAsset ? "input" : "output"),
    hasBalance: Boolean(inputBalance),
    amountMissing: quoteAmount === null,
    restriction,
    quoteState,
    quoteReady: Boolean(quote && previewUi),
    priceImpactPct: quote ? (priceImpactPct ?? 0) : 0,
    actionLabel: actionVerbLabel(t("Swap"), validation.valid && inputAsset ? formatActionAmount(validation.amount, inputAsset.symbol, 4) : null),
    onReview: () => {
      if (previewUi) setStage("review")
    },
    onRetry: () => setQuoteRetry((current) => current + 1),
  })

  const isTransactionStage = [
    "approve_allowance",
    "wallet_sign",
    "processing",
    "submitted",
    "confirmed",
    "refreshing_position",
    "reconciled",
  ].includes(stage)

  return (
    <ActionPageShell
      title="Swap"
      closeHref={returnHref}
      mode={embedded ? "embedded" : "page"}
      density={embedded ? "sidebar" : "default"}
      flowHeaderStage={embedded ? undefined : stage}
      flowHeaderHasSelectStep={false}
      hideTitle={embedded}
      hideClose={embedded}
    >
      {isTransactionStage ? (
        <ActionProcessingStage verb="Swap" preview={previewUi} closeHref={returnHref} stage={stage} />
      ) : null}

      {stage === "success" && successUi ? (
        <ActionSuccessStage success={successUi} closeHref={returnHref} onSecondary={resetSwap} networkCost="swap" />
      ) : null}

      {stage === "review" && previewUi ? (
        <ActionReviewStage
          title={t("Review swap")}
          hideHeader
          preview={previewUi}
          buy={reviewBuy}
          primaryLabel={t("Swap")}
          onPrimary={() => void submitSwap()}
          onSecondary={() => setStage("configure")}
          primaryPending={isPending}
          networkCost={sendsTransaction(walletSteps) ? "swap" : undefined}
          liveGas={liveGas}
          ethValue={swapEthValue}
          confirmationGate={
            quote && needsImpactConsent(priceImpactPct)
              ? {
                  checked: acceptedPriceImpact,
                  onCheckedChange: setAcceptedPriceImpact,
                  label: t("I understand this swap may result in a significant loss of value."),
                }
              : undefined
          }
        />
      ) : null}

      {stage === "configure" || stage === "error" ? (
        <div className="flex flex-col gap-1">
          <div className="flex flex-col gap-1">
            <SwapAssetField
              label={t("Sell")}
              amount={amount}
              onAmountChange={(value) => {
                keepSellAsset()
                setAmount(value)
              }}
              assetId={inputAssetId}
              onOpenAssetPicker={() => setPickerSide("input")}
              fiatLabel={exact((Number(amount) || 0) * inputPriceUsd)}
              balanceLabel={guest ? undefined : formatAmount(walletBalanceAmount)}
              onBalanceClick={() => {
                // Nothing to fill (an empty or ineligible balance, or ETH under its gas reserve): the field stays as it is instead of reading "0" with an error the user did not cause by typing.
                if (!(maxAmount > 0) || !inputBalance) return
                keepSellAsset()
                // The exact chain balance (less the ETH gas reserve, in base units), never a number rounded above it.
                const maxText = getMaxSwapInputText(inputBalance, {
                  originProduct: "wallet",
                  chainId: SWAP_CHAIN_ID,
                  outputAssetId,
                })
                setAmount(maxFillAmount(maxText, tokenInputDecimals(inputPriceUsd, inputAsset?.decimals)))
              }}
              aside={
                !guest && inputBalance && walletBalanceAmount > 0 && !(Number(amount) > 0) ? (
                  <PercentChips
                    onPercent={(fraction) => {
                      keepSellAsset()
                      setAmount(fractionAmount(walletBalanceAmount, fraction, tokenInputDecimals(inputPriceUsd, inputAsset?.decimals)))
                    }}
                    onMax={() => {
                      if (!(maxAmount > 0)) return
                      keepSellAsset()
                      const maxText = getMaxSwapInputText(inputBalance, {
                        originProduct: "wallet",
                        chainId: SWAP_CHAIN_ID,
                        outputAssetId,
                      })
                      setAmount(maxFillAmount(maxText, tokenInputDecimals(inputPriceUsd, inputAsset?.decimals)))
                    }}
                  />
                ) : null
              }
              tone="raised"
            />

            <SwapAssetField
              label={t("Buy")}
              // A failed quote reads "Not available", never "0" or "$0.00" (spec, section 5).
              amount={steady.outputAmount !== null ? formatQuoteAmount(steady.outputAmount) : quoteFailed ? "" : "0"}
              readOnly
              assetId={outputAssetId}
              onOpenAssetPicker={() => setPickerSide("output")}
              fiatLabel={
                steady.outputAmount !== null
                  ? exact(swapBuyValueUsd(steady.outputAmount, outputPriceUsd, quoteAmount, inputPriceUsd, swapFeeBps))
                  : quoteFailed
                    ? ""
                    : exact(0)
              }
              aside={
                // Only until something is picked: the shortcuts are for an empty Buy side, never a second time.
                outputAssetId ? null : (
                  <QuickPickIcons
                    items={quickPickAssets(sellableAssets, inputAssetId)}
                    onPick={(assetId) => setOutputAssetId(assetId)}
                  />
                )
              }
              tone="inset"
            />
          </div>
          {outcome ? (
            <div
              className={`rounded-radius-xl border p-4 text-[14px] ${
                outcome.tone === "success"
                  ? "border-brand-light bg-brand-light/30 text-foreground"
                  : "border-danger/30 bg-danger/10 text-foreground"
              }`}
            >
              {outcome.message}
            </div>
          ) : null}
          {/* One action button only: the page's close (x) leaves it (decision 11). */}
          <ActionMainButton
            state={buttonState}
            vars={{ symbol: inputAsset?.symbol, pct: impactPctLabel(priceImpactPct ?? 0) }}
            sticky={!embedded}
          />
          {/* Below the button, so the quote landing never moves it (as on Uniswap): rate and network cost on one line. */}
          {quoteAmount === null || !(quoteAmount > 0) ? (
            // Before an amount there is no fee or gas line; its height is held so the button never moves when it lands.
            <RestingCostLine />
          ) : restriction ? (
            // An amount the button refuses ("Insufficient ETH") sends nothing: no fee, before or after its quote lands, as a refused Earn or Borrow amount.
            <div className={cn(ACTION_INSET_CLASS, "py-1.5 text-[13px] leading-5 tabular-nums text-foreground")}>
              <ActionCostLine conversion={fallbackConversion} cost={gasCostLabel} />
            </div>
          ) : steady.preview ? (
            <div className={cn("transition-opacity duration-200", steady.previewStale && "opacity-60")}>
              <SwapQuoteSummary preview={steady.preview} />
            </div>
          ) : fallbackConversion ? (
            // No reviewable quote (a guest, an amount past the balance): the same one line from the estimate.
            <div className={cn(ACTION_INSET_CLASS, "py-1.5 text-[13px] leading-5 tabular-nums text-foreground")}>
              <ActionCostLine
                conversion={fallbackConversion}
                fee={
                  quote && inputAsset && outputAsset
                    ? swapFeeLabel(
                        quote,
                        { symbol: inputAsset.symbol, priceUsd: inputPriceUsd },
                        { symbol: outputAsset.symbol, priceUsd: outputPriceUsd },
                      )
                    : null
                }
                cost={gasCostLabel}
              />
            </div>
          ) : (
            // An amount before a buy token: the fee at $0.00 and the gas, until the quote lands.
            <div className={cn(ACTION_INSET_CLASS, "py-1.5 text-[13px] leading-5 tabular-nums text-foreground")}>
              <ActionCostLine fee={exact(0)} cost={gasCostLabel} />
            </div>
          )}
        </div>
      ) : null}

      {shownSide !== null ? (
        <SwapAssetPickerDialog
          open={pickerSide !== null}
          onOpenChange={(open) => {
            if (!open) {
              pickerClosedAt.current = Date.now()
              setPickerSide(null)
            }
          }}
          title={shownSide === "input" ? "Sell" : "Buy"}
          assets={swappableAssets}
          gasOnlyAssetIds={noEthSells ? NATIVE_ASSET_IDS : undefined}
          balances={swap.walletBalances}
          selectedAssetId={shownSide === "input" ? inputAssetId : outputAssetId}
          excludedAssetId={shownSide === "input" ? outputAssetId : inputAssetId}
          onSelect={(assetId) => {
            if (shownSide === "input") setPickedInputAssetId(assetId)
            if (shownSide === "output") setOutputAssetId(assetId)
          }}
        />
      ) : null}
    </ActionPageShell>
  )
}

/** Settings → Hide balances: the wallet's balance reads as dots; Max and the % chips still fill the real amount. */
const BALANCE_MASK = "••••"

function SwapAssetField({
  label,
  amount,
  onAmountChange,
  assetId,
  onOpenAssetPicker,
  balanceLabel,
  onBalanceClick,
  fiatLabel,
  tone,
  aside,
  readOnly = false,
}: {
  label: string
  amount: string
  onAmountChange?: (value: string) => void
  assetId?: string
  onOpenAssetPicker: () => void
  balanceLabel?: string
  onBalanceClick?: () => void
  fiatLabel: string
  tone: "raised" | "inset"
  /** The hover chips in the label row (25/50/75/Max on Sell, quick-pick tokens on Buy). */
  aside?: ReactNode
  readOnly?: boolean
}) {
  const { t } = useTranslation()
  const showDollarAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const asset = SWAP_ASSETS.find((item) => item.id === assetId)
  const inputRef = useRef<HTMLInputElement>(null)
  // The typed amount with the viewer's decimal separator ("0,5" in German); the quote is already written out.
  const fittedAmount = useFittedAmount(inputRef, amount, readOnly)
  const display = readOnly ? fittedAmount : localizeDecimalInput(amount)
  const onInput = useAmountInput(inputRef, display, (typed) => onAmountChange?.(cutDecimals(typed, asset?.decimals ?? 18)))
  return (
    <SwapStyleField label={label} tone={tone} aside={aside} className="py-3">
      <div className="mt-1.5 flex min-h-10 items-center justify-between gap-3 max-[360px]:flex-col max-[360px]:items-stretch">
        <div className="min-w-0 flex-1">
          <input
            ref={inputRef}
            value={display}
            readOnly={readOnly}
            onChange={onInput}
            inputMode="decimal"
            className={`w-full min-w-0 border-0 bg-transparent p-0 text-[clamp(1.5rem,4vw,2rem)] font-normal leading-none tracking-[-0.04em] outline-none placeholder:text-muted-foreground/80 ${
              amount && amount !== "0" ? "text-foreground" : "text-muted-foreground/80"
            }`}
            placeholder="0"
            aria-label={label}
            title={readOnly && fittedAmount !== amount ? amount : undefined}
          />
        </div>
        <button
          type="button"
          onClick={onOpenAssetPicker}
          className={assetPillClass({ empty: !asset })}
        >
          {/* Accessible name = "Sell asset: <visible text>" so it contains what is on screen. */}
          <span className="sr-only">{`${t("{side} asset:").replace("{side}", label)} `}</span>
          {asset ? (
            <span className="inline-flex min-w-0 items-center gap-2">
              <SwapAssetIcon asset={asset} size="pill" />
              <span className="truncate">{asset.symbol}</span>
            </span>
          ) : (
            <span className="truncate">{t("Select token")}</span>
          )}
          <PillChevron onBrand={!asset} />
        </button>
      </div>
      <div className="mt-1 flex min-h-5 items-center justify-between gap-3 text-[13px]">
        <span className="min-w-0 truncate text-muted-foreground">{fiatLabel}</span>
        {balanceLabel ? (
          <button
            type="button"
            onClick={onBalanceClick}
            className="-my-1 max-w-[12rem] shrink-0 truncate py-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("Wallet balance")}: <span className="text-foreground">{showDollarAmounts ? balanceLabel : BALANCE_MASK}</span>
          </button>
        ) : null}
      </div>
    </SwapStyleField>
  )
}
