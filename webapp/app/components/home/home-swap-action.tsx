"use client"

import { cn } from "@/lib/utils"
import { useKeptDraft } from "@/app/lib/action-system/use-kept-draft"
import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import type { ReactNode } from "react"

import { cutDecimals, groupDecimalInput, maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { useAmountInput } from "@/app/components/action-page/use-amount-input"
import { RestingCostLine } from "@/app/components/action-page/action-cost-line"
import { effectiveSlippageBps, useAppSettings } from "@/app/lib/settings/app-settings"
import { DEFAULT_SELL_ASSET_ID, defaultSellAssetId } from "@/app/lib/swap-system/default-sell-asset"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import { useCallback, useContext, useEffect, useMemo, useState, useRef } from "react"
import { useFittedAmount, useShrinkToFit } from "@/app/components/action-page/use-fitted-amount"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
import { PhonePinnedButtonContext } from "@/app/components/action-page/phone-pinned-button"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { PercentChips, QuickPickIcons, fractionAmount } from "@/app/components/action-page/field-quick-chips"
import { quickPickAssets } from "@/app/lib/swap-system/quick-picks"
import { SwapSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { localizeFigureLabel } from "@/app/lib/currency/format"
import { useOptionalDisplayPreferences } from "@/app/components/display-preferences"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { PillChevron, assetPillClass } from "@/app/components/action-page/asset-pill"
import { TRANSACT_ACCESS_HREF, useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import { NATIVE_GAS_RESERVE_ETH, SWAP_ASSETS, SWAP_CHAIN_ID } from "@/app/lib/swap-system/catalog"
import { getMaxSwapInputText, sandboxSoldText, swapQuoteAmount, validateSwapInputAmount } from "@/app/lib/swap-system/eligibility"
import { swapQuoteKey, type SwapQuote } from "@/app/lib/swap-system/quote-types"
import { useSteadySwapDisplay } from "@/app/lib/swap-system/use-steady-swap-display"
import { ACTION_INSET_CLASS } from "@/app/components/action-page/action-surface-tokens"
import { shownPriceImpactPct } from "@/app/lib/swap-system/providers/cow-swap"
import { swapSuccessMetrics } from "@/app/lib/swap-system/swap-receipt"
import { sendsTransaction, useEthShortfall, useLiveGasUnits, useNetworkCostLabel } from "@/app/lib/action-system/network-cost"
import { useSwapWalletSteps } from "@/app/lib/swap-system/use-swap-wallet-steps"
import { frontendFeeBps } from "@/app/lib/fees/front-end-fee"
import { actionVerbLabel } from "@/app/lib/action-system/main-button"
import { formatActionAmount } from "@/app/lib/action-system/formatters"
import {
  estimatedSwapFeeUsd,
  pairSwapFeeBps,
  HIGH_PRICE_IMPACT_PCT,
  needsImpactConsent,
  impactPctLabel,
  quoteStateOf,
  slippageValueLabel,
  swapButtonState,
  swapBuyValueUsd,
  swapFeeFigures,
  swapFeeLabel,
  swapFeeUsd,
  swapNetworkCostLabel,
  swapRestrictionLabel,
  type SwapQuoteState,
} from "@/app/lib/swap-system/swap-labels"
import { actionOfHref, type ActionPreviewUi, type ActionStage, type ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { formatQuoteAmount, formatTokenAmount, fixedDigits } from "@/app/lib/format"
import { usePreloadActionStages } from "@/app/lib/action-system/preload-action-stages"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"
import { isStillPending } from "@/app/lib/routers/send-messages"
import { isWalletCancel } from "@/app/lib/routers/user-rejection"





const ActionReviewStage = preloadedComponent(
  () => import("@/app/components/action-page/action-review-stage").then((mod) => mod.ActionReviewStage),
  () => null,
)
const ActionSuccessStage = preloadedComponent(
  () => import("@/app/components/action-page/action-success-stage").then((mod) => mod.ActionSuccessStage),
  () => null,
)
const ActionProcessingStage = preloadedComponent(
  () => import("@/app/components/action-page/action-processing-stage").then((mod) => mod.ActionProcessingStage),
  () => null,
)
const SwapAssetPickerDialog = preloadedComponent(
  () => import("@/app/actions/swap/swap-asset-picker-dialog").then((mod) => mod.SwapAssetPickerDialog),
  () => null,
)

const SwapQuoteSummary = preloadedComponent(
  () => import("@/app/components/action-page/action-metrics").then((mod) => mod.SwapQuoteSummary),
  () => null,
)

// The same one cost line for a guest's estimate, loaded with the summary.
const ActionCostLine = preloadedComponent(
  () => import("@/app/components/action-page/action-metrics").then((mod) => mod.ActionCostLine),
  () => null,
)

const formatAmount = (value: number) => formatTokenAmount(value)
// Sepolia keeps ETH for gas: it shows under "Your tokens" while held, never as a token to swap.
const NATIVE_ASSET_IDS = SWAP_ASSETS.filter((asset) => asset.isNative).map((asset) => asset.id)

export { DEFAULT_SELL_ASSET_ID } from "@/app/lib/swap-system/default-sell-asset"

/** The tokens a link names: a Buy alone takes its Sell from the wallet; a Sell alone buys USDC (ETH for USDC). */
function prefilledAssets(initialFrom?: string, initialTo?: string): { from: string | null; to: string } {
  if (initialTo) return { from: initialFrom && initialFrom !== initialTo ? initialFrom : null, to: initialTo }
  if (initialFrom) return { from: initialFrom, to: initialFrom === "usdc" ? "eth" : "usdc" }
  return { from: DEFAULT_SELL_ASSET_ID, to: "" }
}

const isSwappableAsset = (assetId: string) =>
  SWAP_ASSETS.some((asset) => asset.id === assetId && asset.isSwapEnabled && !asset.isLpToken)

/** The Trade card's Swap. /actions/swap draws the same card, with the tokens its link names and the page it came from. */
export function HomeSwapAction({
  initialFrom,
  initialTo,
  returnHref,
  onStageChange,
}: {
  initialFrom?: string
  initialTo?: string
  returnHref?: string
  /** The Swap page's frame shows the step it is on, as every other action page does. */
  onStageChange?: (stage: ActionStage) => void
} = {}) {
  usePreloadActionStages()
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const swap = useContext(SwapSessionContext)
  // On /actions/swap the page already pins the button on a phone and keeps room for it.
  const pinnedByPage = useContext(PhonePinnedButtonContext)
  const swappableAssets = SWAP_ASSETS.filter((asset) => asset.isSwapEnabled && !asset.isLpToken)
  const prefilled = Boolean(initialFrom || initialTo)
  const draftKey = prefilled ? `home-swap:${initialFrom ?? ""}:${initialTo ?? ""}` : "home-swap"
  const [initial] = useState(() => prefilledAssets(initialFrom, initialTo))
  const [outputAssetId, setOutputAssetId] = useKeptDraft(`${draftKey}:buy`, initial.to)
  // Null until picked when the link names only a Buy token: Sell then follows the wallet's tokens.
  const [pickedSellAssetId, setInputAssetId] = useKeptDraft<string | null>(`${draftKey}:sell`, initial.from)
  const priceFor = useCanonicalPriceFor()
  const walletBalances = swap?.walletBalances
  const defaultInputAssetId = useMemo(
    () =>
      outputAssetId
        ? defaultSellAssetId(outputAssetId, walletBalances ?? [], {
            swappable: isSwappableAsset,
            valueUsd: (assetId, held) => {
              const asset = SWAP_ASSETS.find((item) => item.id === assetId)
              const price = asset ? priceFor(asset.symbol) : null
              return price == null ? Number.NaN : held * price
            },
          })
        : DEFAULT_SELL_ASSET_ID,
    [outputAssetId, priceFor, walletBalances],
  )
  const pickedInputAssetId = pickedSellAssetId ?? defaultInputAssetId
  const networkMode = useNetworkMode()
  const noEthSells = networkMode === "ethereum-sepolia"
  const sellableAssets = !noEthSells ? swappableAssets : swappableAssets.filter((asset) => !asset.isNative)
  const inputAssetId = noEthSells && SWAP_ASSETS.find((a) => a.id === pickedInputAssetId)?.isNative ? (outputAssetId === "usdc" ? "usdt" : "usdc") : pickedInputAssetId
  const [amount, setTypedAmount] = useKeptDraft(`${draftKey}:amount`, "")
  // Once the user acts on the form, Sell stays the token on screen even if the wallet's balances move.
  const setAmount = (value: string) => {
    if (pickedSellAssetId === null) setInputAssetId(inputAssetId)
    setTypedAmount(value)
  }
  // Max slippage comes from Settings in the header: the value set there, or Auto.
  const appSettings = useAppSettings()
  const slippageBps = effectiveSlippageBps(appSettings)
  const autoSlippage = appSettings.slippageBps == null
  /** The latest quote, the key of the request it answers, and whether it is the local estimate shown first. */
  const [quoted, setQuoted] = useState<{ key: string; quote: SwapQuote; indicative: boolean } | null>(null)
  const [quoteState, setQuoteState] = useState<SwapQuoteState>("idle")
  // The failed quote's status ("unsupported", "expired", "error"), for the status line's reason.
  const [quoteRetry, setQuoteRetry] = useState(0)
  const [pickerSide, setPickerSide] = useState<"input" | "output" | null>(null)
  const [shownSide, setShownSide] = useState<"input" | "output" | null>(null)
  if (pickerSide !== null && pickerSide !== shownSide) setShownSide(pickerSide)
  const pickerClosedAt = useRef(0)
  const [stage, setStage] = useActionStage<ActionStage>("configure")
  useEffect(() => onStageChange?.(stage), [onStageChange, stage])
  const [isPending, setIsPending] = useState(false)
  const [outcome, setOutcome] = useState<{ tone: "success" | "error"; message: string } | null>(null)
  const [reviewPreviewUi, setReviewPreviewUi] = useState<ActionPreviewUi | null>(null)
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [acceptedPriceImpact, setAcceptedPriceImpact] = useState(false)
  const networkGuard = useActionNetworkGuard()

  const inputAsset = SWAP_ASSETS.find((asset) => asset.id === inputAssetId) ?? null
  const outputAsset = SWAP_ASSETS.find((asset) => asset.id === outputAssetId) ?? null
  // Live prices; no price is unpriced (NaN, which the currency formatters show as "—"), never the catalog's 0.
  const inputPriceUsd = inputAsset ? (priceFor(inputAsset.symbol) ?? Number.NaN) : Number.NaN
  const outputPriceUsd = outputAsset ? (priceFor(outputAsset.symbol) ?? Number.NaN) : Number.NaN
  const inputBalance = swap?.walletBalances.find(
    (balance) => balance.assetId === inputAsset?.id && balance.sourceType === "wallet",
  )
  const inputBalanceLabel = inputAsset && inputBalance ? formatAmount(inputBalance.amount) : null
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
      inputBalance && inputAsset && outputAsset
        ? validateSwapInputAmount({
            amountText: soldText,
            balance: inputBalance,
            context: { originProduct: "wallet", chainId: SWAP_CHAIN_ID, outputAssetId },
          })
        : ({ valid: false, reason: "unsupported_asset", amount: null, maxAmount: 0 } as const),
    [inputAsset, inputBalance, outputAsset, outputAssetId, soldText],
  )
  const quoteAmount = swapQuoteAmount(soldText)
  // The quote the inputs on screen ask for. A quote for another amount, pair or slippage is never shown or sent, and the local estimate shown first is never reviewed: Review waits for the server quote of the same request.
  const requestKey =
    inputAsset && outputAsset && quoteAmount !== null
      ? swapQuoteKey({
          chainId: SWAP_CHAIN_ID,
          inputAssetId,
          outputAssetId,
          inputAmount: quoteAmount,
          slippageBps,
          autoSlippage,
        })
      : null
  const current = quoted && quoted.key === requestKey ? quoted : null
  const quote = current?.quote ?? null
  const walletSteps = useSwapWalletSteps(swap ?? {}, quote)
  // The gas comes in en-US digits ("~ $0.24"); it takes the viewer's, as the fee beside it does ("$0,00 · ~ $0,24").
  // The gas the review reads for this quote's calls, live and shared with it, so the form and the review show one estimate.
  const estimateNetworkGas = swap?.estimateNetworkGas
  const liveGas = useMemo(() => (estimateNetworkGas && quote ? () => estimateNetworkGas(quote) : undefined), [estimateNetworkGas, quote])
  const liveGasUnits = useLiveGasUnits(liveGas)
  const gasCostLabelEn = useNetworkCostLabel("swap", { walletSteps, liveGasUnits })
  // Too little ETH for the swap's gas (plus the ETH it sells): the button reads "Insufficient ETH" and opens no wallet.
  const swapEthValue = inputAsset?.isNative && quoteAmount !== null ? quoteAmount : 0
  const gasShort = useEthShortfall(quote && sendsTransaction(walletSteps) ? "swap" : undefined, { walletSteps, ethValue: swapEthValue, liveGasUnits })
  const gasCostLabel = gasCostLabelEn ? localizeFigureLabel(gasCostLabelEn) : gasCostLabelEn
  const quoteReviewable = Boolean(current && !current.indicative)
  const priceImpactPct = quote ? shownPriceImpactPct(quote, inputPriceUsd, outputPriceUsd) : 0
  const getQuote = swap?.getQuote
  const getIndicativeQuote = swap?.getIndicativeQuote

  useEffect(() => {
    setAcceptedPriceImpact(false)
    if (!getQuote || !getIndicativeQuote || quoteAmount === null || !inputAsset || !outputAsset) {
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
    const key = swapQuoteKey(request)
    setQuoted(null)
    setQuoteState("loading")

    // Convex remains authoritative: review stays disabled until the server quote replaces this estimate, and an estimate that lands after the server quote never replaces it.
    void getIndicativeQuote(request).then((indicativeQuote) => {
      if (cancelled || indicativeQuote.status !== "valid") return
      setQuoted((latest) =>
        latest && latest.key === key && !latest.indicative ? latest : { key, quote: indicativeQuote, indicative: true },
      )
    })

    const timeout = window.setTimeout(() => {
      void getQuote(request)
        .then((nextQuote) => {
          if (cancelled) return
          if (nextQuote.status === "valid") setQuoted({ key, quote: nextQuote, indicative: false })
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
  }, [
    autoSlippage,
    getIndicativeQuote,
    getQuote,
    inputAsset,
    inputAssetId,
    outputAsset,
    outputAssetId,
    quoteAmount,
    quoteRetry,
    slippageBps,
  ])

  // Load the review, pending and receipt steps once an amount is typed, so pressing Swap never flashes the generic "Amount / Continue" loading form between steps.
  const hasAmount = amount.trim() !== ""
  useEffect(() => {
    if (!hasAmount) return
    void import("@/app/components/action-page/action-review-stage")
    void import("@/app/components/action-page/action-processing-stage")
    void import("@/app/components/action-page/action-success-stage")
  }, [hasAmount])

  useEffect(() => {
    setOutcome(null)
    if (stage === "review" || stage === "error") setStage("configure")
  }, [amount, autoSlippage, inputAssetId, outputAssetId, slippageBps])

  const previewUi = useMemo<ActionPreviewUi | null>(() => {
    if (!swap || !quote || !validation.valid || !inputAsset || !outputAsset) return null
    const approvalRequired = swap.requiresApproval(inputAsset.id, validation.amount)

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
      balanceLabel: t("Balance"),
      balanceValue: `${formatAmount(validation.maxAmount)} ${inputAsset.symbol}`,
      maxAmount: validation.maxAmount,
      // The review's key rows, as on /actions/swap: Rate, Minimum received, Price impact, Provider and the fees.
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
      executionSteps: [
        ...(approvalRequired ? [{ id: "approve", label: `Approve ${inputAsset.symbol}` }] : []),
        { id: "sign", label: t("Confirm in wallet") },
        { id: "submit", label: t("Submit") },
      ],
    }
  }, [
    amount,
    autoSlippage,
    exact,
    inputAsset,
    inputPriceUsd,
    networkGuard.blockedReason,
    outputAsset,
    outputPriceUsd,
    priceImpactPct,
    quote,
    swap,
    t,
    validation,
    walletSteps,
  ])

  const submitSwap = useCallback(async () => {
    if (
      !swap ||
      !quote ||
      !quoteReviewable ||
      !previewUi ||
      !validation.valid ||
      !inputAsset ||
      !outputAsset ||
      isPending
    )
      return
    // Right before signing: the quote sent must be the one reviewed. A quote refreshed meanwhile goes back to review.
    if (reviewPreviewUi && reviewPreviewUi.quoteId !== quote.id) {
      setReviewPreviewUi(null)
      setOutcome({ tone: "error", message: t("The quote changed. Review the updated amount before continuing.") })
      setStage("configure")
      return
    }
    // Safety parity with /actions/swap: never submit on the wrong network, and require an explicit acknowledgement for a high price-impact swap.
    if (networkGuard.isWrongNetwork && !(await networkGuard.switchToTarget())) return
    if (needsImpactConsent(priceImpactPct) && !acceptedPriceImpact) return
    setIsPending(true)
    setOutcome(null)

    try {
      const { runActionSubmitFlow } = await import("@/app/lib/action-system/action-submit-runtime")
      const approvalRequired = swap.requiresApproval(inputAsset.id, validation.amount)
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
          const transaction = await swap.executeSwap(quote, follow)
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
      const transaction = result.transaction
      if (transaction.status !== "confirmed") throw new Error(transaction.failureReason ?? t("Swap failed."))

      const received = transaction.outputAmount || quote.estimatedOutputAmount
      setSuccessUi({
        quoteId: quote.id,
        title: t("Swap successful"),
        receiptHash: transaction.swapTransactionHash ?? null,
        receiptChainId: SWAP_CHAIN_ID,
        metrics: swapSuccessMetrics(previewUi.metrics, transaction, t),
        // One small swap receipt: Sold, Received and the hash; no second rows card or barcode.
        compactReceipt: true,
        ...(returnHref && actionOfHref(returnHref)?.product === "loop"
          ? { primaryCtaLabel: t("Back to Leverage"), primaryCtaHref: returnHref }
          : { primaryCtaLabel: t("View wallet"), primaryCtaHref: "/portfolio?tab=wallet" }),
        secondaryCtaLabel: t("Swap again"),
        receiptContext: {
          verb: t("Sold"),
          amountUsd: validation.amount * inputPriceUsd,
          amountLabel: `${formatQuoteAmount(validation.amount)} ${inputAsset.symbol}`,
          rateLabel: t("Received"),
          rateValue: `${formatQuoteAmount(received)} ${outputAsset.symbol}`,
          marketValue: quote.provider,
          // Carry the real quote fee so the inline receipt matches the estimate and the permalink receipt instead of a hash-derived amount.
          platformFeeUsd: swapFeeUsd(quote, inputPriceUsd, outputPriceUsd),
          platformFeeTokens: swapFeeFigures(
            quote,
            { symbol: inputAsset.symbol, priceUsd: inputPriceUsd },
            { symbol: outputAsset.symbol, priceUsd: outputPriceUsd },
          ).platformFeeTokens,
        },
      })
      setStage("success")
    } catch (error) {
      if (isWalletCancel(error)) reportWalletCancelled(true)
      else reportActionFailure(actionErrorMessage(error, t("Swap failed.")), { pending: isStillPending(error) })
      setStage("review")
    } finally {
      setIsPending(false)
    }
  }, [
    acceptedPriceImpact,
    amount,
    inputAsset,
    inputPriceUsd,
    isPending,
    networkGuard.isWrongNetwork,
    outputAsset,
    outputPriceUsd,
    previewUi,
    priceImpactPct,
    quote,
    quoteReviewable,
    returnHref,
    reviewPreviewUi,
    swap,
    t,
    validation,
  ])

  const resetSwap = useCallback(() => {
    // Back to a fresh Home: Sell on the default token (ETH), never empty. A linked swap keeps the tokens it named.
    if (!prefilled) {
      setInputAssetId(DEFAULT_SELL_ASSET_ID)
      setOutputAssetId("")
    }
    setTypedAmount("")
    setQuoted(null)
    setReviewPreviewUi(null)
    setSuccessUi(null)
    setOutcome(null)
    setAcceptedPriceImpact(false)
    setStage("configure")
  }, [prefilled])

  const accessCta = useTransactAccessCta()
  // A guest has no wallet: no balance line at all, never "Balance: 0" (empty-states spec, section 5).
  const guest = useTransactAccess() === "guest"
  const accessLabel = accessCta.label
  // No quote for the amount: a transient failure ("Try again") or a pair no venue quotes. A guest's estimate needs both prices: without one Buy reads "Not available", never "0" for the amount typed.
  const unpricedForGuest =
    guest && Boolean(inputAssetId && outputAssetId) && Number(amount) > 0 && !(inputPriceUsd > 0 && outputPriceUsd > 0)
  const quoteFailed = quoteState === "error" || quoteState === "unsupported" || unpricedForGuest
  const inputAmount = Number(amount)
  const swapFeeBps = pairSwapFeeBps(inputAsset?.symbol, outputAsset?.symbol, frontendFeeBps("swap"))
  // Before a quote, what the amount buys at oracle prices, less Avana's fee: a live quote takes the fee from the tokens bought.
  const oracleEstimate = accessLabel && inputAsset && outputAsset && inputAsset.id !== outputAsset.id &&
    /^\d*(?:\.\d+)?$/.test(amount.trim()) && Number.isFinite(inputAmount) && inputAmount > 0 &&
    Number.isFinite(inputPriceUsd) && inputPriceUsd > 0 && Number.isFinite(outputPriceUsd) && outputPriceUsd > 0
    ? ((inputAmount * inputPriceUsd) / outputPriceUsd) * (1 - swapFeeBps / 10_000)
    : null
  // Buy and the quote line hold steady while the next quote loads: never "0", never a vanishing row.
  const steady = useSteadySwapDisplay({
    pairKey: inputAssetId && outputAssetId ? `${inputAssetId}>${outputAssetId}` : null,
    quoteAmount,
    quotedOutput: quote?.estimatedOutputAmount ?? null,
    quotedInput: quote ? quoteAmount : null,
    loading: quoteState === "loading",
    inputPriceUsd,
    outputPriceUsd,
    preview: quoteReviewable ? previewUi : null,
    feeBps: swapFeeBps,
  })
  const steadyOutput = steady.outputAmount ?? oracleEstimate
  const fallbackConversion =
    inputAsset && outputAsset && quoteAmount !== null && quoteAmount > 0 && steadyOutput !== null && steadyOutput > 0
      ? `1 ${inputAsset.symbol} = ${formatQuoteAmount(steadyOutput / quoteAmount)} ${outputAsset.symbol}`
      : null
  const outputAmount = steady.outputAmount ?? oracleEstimate
  // With no quote yet (a guest), the fee is the front-end rate on the tokens bought, as a quote takes it.
  const estimatedFeeUsd = quote
    ? swapFeeUsd(quote, inputPriceUsd, outputPriceUsd)
    : estimatedSwapFeeUsd((outputAmount ?? 0) / (1 - swapFeeBps / 10_000), outputPriceUsd, swapFeeBps)
  // In the token it is taken in, as the quote's fee reads: the tokens bought before a quote lands.
  const fallbackFeeLabel =
    Number.isFinite(estimatedFeeUsd) && outputAsset
      ? swapFeeLabel(
          quote ?? { feeAmount: ((outputAmount ?? 0) / (1 - swapFeeBps / 10_000)) * (swapFeeBps / 10_000), feeInOutput: true },
          { symbol: inputAsset?.symbol ?? "", priceUsd: inputPriceUsd },
          { symbol: outputAsset.symbol, priceUsd: outputPriceUsd },
        )
      : null

  const restriction =
    !guest &&
    !validation.valid && inputAsset && validation.reason !== "invalid_amount" && validation.reason !== "unsupported_asset"
      ? swapRestrictionLabel(validation.reason, inputAsset, t, formatAmount, NATIVE_GAS_RESERVE_ETH)
      : gasShort
        ? swapRestrictionLabel("insufficient_balance", { symbol: "ETH", minimumSwapAmount: 0, maximumSwapAmount: 0 }, t, formatAmount, NATIVE_GAS_RESERVE_ETH)
        : null

  const buttonState = swapButtonState({
    access: accessLabel ? { label: accessLabel, href: TRANSACT_ACCESS_HREF, onClick: accessCta.onClick } : null,
    wrongNetwork: null,
    working: isPending,
    swapsAvailable: swap?.swapsAvailable !== false,
    hasInput: Boolean(inputAssetId),
    hasOutput: Boolean(outputAssetId),
    onSelectToken: () => setPickerSide(outputAssetId ? "input" : "output"),
    hasBalance: Boolean(inputBalance),
    amountMissing: quoteAmount === null,
    restriction,
    quoteState,
    quoteReady: quoteReviewable && validation.valid,
    priceImpactPct: quoteReviewable ? (priceImpactPct ?? 0) : 0,
    actionLabel: actionVerbLabel(t("Swap"), validation.valid && inputAsset ? formatActionAmount(validation.amount, inputAsset.symbol, 4) : null),
    onReview: () => {
      if (previewUi) {
        setReviewPreviewUi(previewUi)
        setStage("review")
      }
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
    <div className="flex flex-col gap-1">
      {isTransactionStage ? (
        <ActionProcessingStage verb="Swap" preview={reviewPreviewUi ?? previewUi} onClose={resetSwap} stage={stage} />
      ) : null}

      {stage === "success" && successUi ? (
        <ActionSuccessStage success={successUi} onSecondary={resetSwap} secondaryLabel="Swap again" networkCost="swap" />
      ) : null}

      {stage === "review" && (reviewPreviewUi ?? previewUi) ? (
        <ActionReviewStage
          title={t("Review swap")}
          hideHeader
          preview={(reviewPreviewUi ?? previewUi)!}
          buy={
            quote && outputAsset
              ? {
                  label: t("Buy"),
                  amount: formatQuoteAmount(quote.estimatedOutputAmount),
                  assetSymbol: outputAsset.symbol,
                  approxUsdLabel: exact(swapBuyValueUsd(quote.estimatedOutputAmount, outputPriceUsd, quote.inputAmount, inputPriceUsd, quote.feeBps)),
                }
              : undefined
          }
          primaryLabel={t("Swap")}
          onPrimary={() => void submitSwap()}
          onSecondary={() => setStage("configure")}
          primaryPending={isPending}
          networkCost={sendsTransaction(walletSteps) ? "swap" : undefined}
          liveGas={liveGas}
          ethValue={swapEthValue}
          amountVariant="raised"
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
        <>
          <div className="flex flex-col gap-1">
            <HomeSwapAssetField
              label={t("Sell")}
              amount={amount}
              onAmountChange={setAmount}
              assetId={inputAssetId}
              onOpenAssetPicker={() => setPickerSide("input")}
              fiatLabel={exact((Number(amount) || 0) * inputPriceUsd)}
              balanceLabel={guest ? undefined : inputBalanceLabel}
              onBalanceClick={
                inputBalance
                  ? () => {
                      // The Swap page's Max: the exact chain balance, less the ETH gas reserve in base units.
                      const maxText = getMaxSwapInputText(inputBalance, {
                        originProduct: "wallet",
                        chainId: SWAP_CHAIN_ID,
                        outputAssetId,
                      })
                      if (!(Number(maxText) > 0)) return
                      setAmount(maxFillAmount(maxText, tokenInputDecimals(inputPriceUsd, inputAsset?.decimals)))
                    }
                  : undefined
              }
              aside={
                !guest && inputBalance && inputBalance.amount > 0 && !(Number(amount) > 0) ? (
                  <PercentChips
                    onPercent={(fraction) =>
                      setAmount(fractionAmount(inputBalance.amount, fraction, tokenInputDecimals(inputPriceUsd, inputAsset?.decimals)))
                    }
                    onMax={() => {
                      const maxText = getMaxSwapInputText(inputBalance, {
                        originProduct: "wallet",
                        chainId: SWAP_CHAIN_ID,
                        outputAssetId,
                      })
                      if (Number(maxText) > 0)
                        setAmount(maxFillAmount(maxText, tokenInputDecimals(inputPriceUsd, inputAsset?.decimals)))
                    }}
                  />
                ) : null
              }
              tone="raised"
            />
            <div>
              <HomeSwapAssetField
                label={t("Buy")}
                // A failed quote reads "Not available", never "0" or "$0.00" (spec, section 5).
                amount={outputAmount === null ? (quoteFailed ? "" : "0") : formatQuoteAmount(outputAmount)}
                assetId={outputAssetId}
                onOpenAssetPicker={() => setPickerSide("output")}
                fiatLabel={
                  outputAmount === null
                    ? quoteFailed
                      ? ""
                      : exact(0)
                    : exact(swapBuyValueUsd(outputAmount, outputPriceUsd, quoteAmount, inputPriceUsd, swapFeeBps))
                }
                readOnly
                aside={
                  outputAssetId ? null : (
                    <QuickPickIcons
                      items={quickPickAssets(sellableAssets, inputAssetId)}
                      onPick={(assetId) => setOutputAssetId(assetId)}
                    />
                  )
                }
                tone="inset"
              />
              {!quote && oracleEstimate !== null ? (
                <p className="px-1 pt-1.5 text-xs text-muted-foreground">{t("Estimate at oracle prices")}</p>
              ) : null}
            </div>
          </div>

          {outcome ? (
            <div className="rounded-radius-xl border border-danger/30 bg-danger/10 p-4 text-[14px] text-foreground">
              {outcome.message}
            </div>
          ) : null}

          {/* Below lg the Swap button is pinned to the screen's bottom, as on /actions/swap; desktop keeps it under the card. */}
          <PhonePinnedButtonContext.Provider value>
            <ActionMainButton
              state={buttonState}
              vars={{ symbol: inputAsset?.symbol, pct: impactPctLabel(priceImpactPct ?? 0) }}
            />
          </PhonePinnedButtonContext.Provider>

          {/* Below the button, so the quote landing never moves it (as on Uniswap). */}
          {quoteAmount === null || !(quoteAmount > 0) ? (
            // Before an amount there is no fee or gas line; its height is held so the button never moves when it lands.
            <RestingCostLine />
          ) : restriction ? (
            // An amount the button refuses ("Insufficient ETH") sends nothing: no fee, neither the refused amount's once its quote lands ("Avana fee $15.25") nor a $0.00, as on a refused Earn or Borrow amount.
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
                fee={fallbackFeeLabel}
                cost={gasCostLabel}
              />
            </div>
          ) : (
            // An amount before a buy token: the fee at $0.00 and the gas, until the quote lands.
            <div className={cn(ACTION_INSET_CLASS, "py-1.5 text-[13px] leading-5 tabular-nums text-foreground")}>
              <ActionCostLine fee={exact(0)} cost={gasCostLabel} />
            </div>
          )}
          {/* The pinned button's room, so it never covers the line above; /actions/swap's page keeps that room itself. */}
          {pinnedByPage ? null : (
            <div aria-hidden className="h-[calc(env(safe-area-inset-bottom)+6rem)] shrink-0 lg:hidden" data-testid="swap-pinned-button-room" />
          )}
        </>
      ) : null}

      {(stage === "configure" || stage === "error") && shownSide !== null && (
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
          balances={swap?.walletBalances ?? []}
          selectedAssetId={shownSide === "input" ? inputAssetId : outputAssetId}
          excludedAssetId={shownSide === "input" ? outputAssetId : inputAssetId}
          onSelect={(assetId) => {
            if (shownSide === "input") {
              setInputAssetId(assetId)
              if (assetId === outputAssetId) setOutputAssetId("")
            }
            if (shownSide === "output") setOutputAssetId(assetId)
          }}
        />
      )}
    </div>
  )
}

/** Settings → Hide balances: the wallet's balance reads as dots; Max and the % chips still fill the real amount. */
const BALANCE_MASK = "••••"

function HomeSwapAssetField({
  label,
  amount,
  onAmountChange,
  assetId,
  onOpenAssetPicker,
  fiatLabel,
  balanceLabel,
  onBalanceClick,
  readOnly = false,
  tone,
  aside,
}: {
  label: string
  amount: string
  onAmountChange?: (value: string) => void
  assetId: string
  onOpenAssetPicker: () => void
  fiatLabel: string
  balanceLabel?: string | null
  onBalanceClick?: () => void
  readOnly?: boolean
  tone: "raised" | "inset"
  /** The hover chips in the label row (25/50/75/Max on Sell, quick-pick tokens on Buy). */
  aside?: ReactNode
}) {
  const { t } = useTranslation()
  const showDollarAmounts = useOptionalDisplayPreferences()?.showDollarAmounts ?? true
  const asset = SWAP_ASSETS.find((item) => item.id === assetId) ?? null
  const inputRef = useRef<HTMLInputElement>(null)
  // The typed amount grouped in the viewer's digits as Deposit's field ("99,999,999,999"; "0,5" in German); the quote is already written out.
  const fittedAmount = useFittedAmount(inputRef, amount, readOnly)
  const display = readOnly ? fittedAmount : groupDecimalInput(amount)
  // A long typed amount is drawn smaller to stay whole, as the other amount fields'.
  useShrinkToFit(inputRef, display, !readOnly)
  const onInput = useAmountInput(inputRef, display, (typed) => onAmountChange?.(cutDecimals(typed, asset?.decimals ?? 18)))
  return (
    <SwapStyleField label={label} tone={tone} aside={aside} className="py-3">
      {/* Row sizing mirrors the shared ActionAmountCard (borrow/repay/claim/remove) exactly —
          no min-heights — so the Swap Sell/Buy cards are the SAME height as the other tabs'
          cards and there's no card-size shift when switching tabs. */}
      <div className="mt-1.5 flex items-center justify-between gap-3 max-[360px]:flex-col max-[360px]:items-start">
        <div className="min-w-0 flex-1">
          <input
            ref={inputRef}
            value={display}
            readOnly={readOnly}
            onChange={onInput}
            inputMode="decimal"
            className={`h-[1em] w-full min-w-0 border-0 bg-transparent p-0 text-[clamp(1.5rem,4vw,2rem)] font-normal leading-none tracking-[-0.02em] outline-none placeholder:text-muted-foreground/80 ${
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
          {/* Fixed-geometry pill: a size-7 token icon fits inside the stable box so
              it never resizes between "Select asset" and a picked asset. Mirrors the
              shared ActionAmountCard pill (ASSET_PILL_CLASS) so the box is identical
              across the homepage, action pages, and detail pages. */}
          <span className="inline-flex min-w-0 items-center gap-2">
            {asset ? (
              <>
                <ActionTokenIcon symbol={asset.symbol} size="pill" />
                <span className="truncate">{asset.symbol}</span>
              </>
            ) : (
              <span>{t("Select token")}</span>
            )}
          </span>
          <PillChevron onBrand={!asset} />
        </button>
      </div>
      <div className="mt-1 flex items-center justify-between gap-3 text-[13px] leading-5">
        <span className="min-w-0 truncate text-muted-foreground">{fiatLabel}</span>
        {balanceLabel ? (
          <button
            type="button"
            onClick={onBalanceClick}
            className="-my-1 max-w-[12rem] shrink-0 truncate py-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("Balance")}: <span className="text-foreground">{showDollarAmounts ? balanceLabel : BALANCE_MASK}</span>
          </button>
        ) : null}
      </div>
    </SwapStyleField>
  )
}
