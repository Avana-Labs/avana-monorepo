"use client"

import { cn } from "@/lib/utils"
import { useKeptDraft } from "@/app/lib/action-system/use-kept-draft"
import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import type { ReactNode } from "react"

import { localizeDecimalInput, maxFillAmount, tokenInputDecimals, typedAmount } from "@/app/lib/action-system/amount-input"
import { effectiveSlippageBps, useAppSettings } from "@/app/lib/settings/app-settings"
import { DEFAULT_SELL_ASSET_ID } from "@/app/lib/swap-system/default-sell-asset"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import { useCallback, useContext, useEffect, useMemo, useState, useRef } from "react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { ActionTokenIcon } from "@/app/components/action-page/action-token-icon"
import { ActionMainButton } from "@/app/components/action-page/action-main-button"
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
import { useNetworkCostLabel } from "@/app/lib/action-system/network-cost"
import { feeUsdLabel } from "@/app/lib/action-system/wallet-flow"
import {
  HIGH_PRICE_IMPACT_PCT,
  impactPctLabel,
  quoteStateOf,
  slippageValueLabel,
  swapButtonState,
  swapNetworkCostLabel,
  swapRestrictionLabel,
  type SwapQuoteState,
} from "@/app/lib/swap-system/swap-labels"
import type { ActionPreviewUi, ActionStage, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { formatQuoteAmount, formatTokenAmount, fixedDigits } from "@/app/lib/format"
import { usePreloadActionStages } from "@/app/lib/action-system/preload-action-stages"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { reportActionFailure, reportWalletCancelled } from "@/app/lib/routers/wallet-steps"





// Each piece downloads once the page is idle and then draws in place (`preloadedComponent`). A `next/dynamic` piece
// first drawn mid-form (the quote summary when the Buy token is picked) suspended to the page's loading boundary, whose
// stand-in is an empty Swap form: the card flashed to 0 and back (Josue, 22 Dec).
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
  () => import("@/app/swap/swap-asset-picker-dialog").then((mod) => mod.SwapAssetPickerDialog),
  () => null,
)

// Loaded once a quote is in, so the home page's first load keeps the metrics module (and its fee-rule reads) out.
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

export { DEFAULT_SELL_ASSET_ID } from "@/app/lib/swap-system/default-sell-asset"

export function HomeSwapAction() {
  usePreloadActionStages()
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const swap = useContext(SwapSessionContext)
  const swappableAssets = SWAP_ASSETS.filter((asset) => asset.isSwapEnabled && !asset.isLpToken)
  // Sell starts on ETH as a neutral base (guests see a 0 amount; connected wallets see their
  // ETH balance). Buy still starts empty so the user picks the destination.
  const [outputAssetId, setOutputAssetId] = useKeptDraft("home-swap:buy", "")
  const [pickedInputAssetId, setInputAssetId] = useKeptDraft("home-swap:sell", DEFAULT_SELL_ASSET_ID)
  // Josue: no ETH on Sepolia, on either side (test WETH cannot unwrap, so a buy reads "Pair unavailable"); Sandbox keeps ETH.
  const networkMode = useNetworkMode()
  const noEthSells = networkMode === "ethereum-sepolia"
  const sellableAssets = !noEthSells ? swappableAssets : swappableAssets.filter((asset) => !asset.isNative)
  const inputAssetId = noEthSells && SWAP_ASSETS.find((a) => a.id === pickedInputAssetId)?.isNative ? (outputAssetId === "usdc" ? "usdt" : "usdc") : pickedInputAssetId
  const [amount, setAmount] = useKeptDraft("home-swap:amount", "")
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
  // The side the picker last opened for, kept while it closes: unmounted with `pickerSide`, the sheet vanished at once
  // instead of sliding down.
  const [shownSide, setShownSide] = useState<"input" | "output" | null>(null)
  if (pickerSide !== null && pickerSide !== shownSide) setShownSide(pickerSide)
  // The click that picks a token closes the pop-up and could land on "Select token" under it, opening the picker
  // again by itself (B1z4): the button ignores clicks just after the pop-up closes.
  const pickerClosedAt = useRef(0)
  const [stage, setStage] = useActionStage<ActionStage>("configure")
  const [isPending, setIsPending] = useState(false)
  const [outcome, setOutcome] = useState<{ tone: "success" | "error"; message: string } | null>(null)
  const [reviewPreviewUi, setReviewPreviewUi] = useState<ActionPreviewUi | null>(null)
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [acceptedPriceImpact, setAcceptedPriceImpact] = useState(false)
  const networkGuard = useActionNetworkGuard()

  const inputAsset = SWAP_ASSETS.find((asset) => asset.id === inputAssetId) ?? null
  const outputAsset = SWAP_ASSETS.find((asset) => asset.id === outputAssetId) ?? null
  // Live prices; no price is unpriced (NaN, which the currency formatters show as "—"), never the catalog's 0.
  const priceFor = useCanonicalPriceFor()
  const inputPriceUsd = inputAsset ? (priceFor(inputAsset.symbol) ?? Number.NaN) : Number.NaN
  const outputPriceUsd = outputAsset ? (priceFor(outputAsset.symbol) ?? Number.NaN) : Number.NaN
  const inputBalance = swap?.walletBalances.find(
    (balance) => balance.assetId === inputAsset?.id && balance.sourceType === "wallet",
  )
  const inputBalanceLabel = inputAsset && inputBalance ? formatAmount(inputBalance.amount) : null
  // The gas comes in en-US digits ("~ $0.24"); it takes the viewer's, as the fee beside it does ("$0,00 · ~ $0,24").
  const gasCostLabelEn = useNetworkCostLabel("swap")
  const gasCostLabel = gasCostLabelEn ? localizeFigureLabel(gasCostLabelEn) : gasCostLabelEn
  // What the swap sells: the typed amount, or in the Sandbox the exact balance when the field holds Max.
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
  // The amount Buy is quoted for: the typed number as soon as there is one, even past the balance, so the output shows
  // while the user types (the quote waits 250 ms for the typing to settle). Review still needs a valid amount.
  const quoteAmount = swapQuoteAmount(soldText)
  // The quote the inputs on screen ask for. A quote for another amount, pair or slippage is never shown or sent, and
  // the local estimate shown first is never reviewed: Review waits for the server quote of the same request.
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
  const quoteReviewable = Boolean(current && !current.indicative)
  // CoW quotes carry no market price: the impact is the USD value out against the USD value in.
  const priceImpactPct = quote ? shownPriceImpactPct(quote, inputPriceUsd, outputPriceUsd) : 0
  const getQuote = swap?.getQuote
  const getIndicativeQuote = swap?.getIndicativeQuote

  useEffect(() => {
    // A fresh quote invalidates any prior high-impact acknowledgement.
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

    // Update the Buy card from the local shared swap engine immediately. Convex remains
    // authoritative: review stays disabled until the server quote replaces this estimate, and an
    // estimate that lands after the server quote never replaces it.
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

  // Load the review, pending and receipt steps once an amount is typed, so pressing Swap never flashes the generic
  // "Amount / Continue" loading form between steps.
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
      // No Buy row: the review shows the Buy field just above.
      marketLabel: "",
      marketValue: "",
      balanceLabel: t("Balance"),
      balanceValue: `${formatAmount(validation.maxAmount)} ${inputAsset.symbol}`,
      maxAmount: validation.maxAmount,
      // The review's key rows, as on /swap: Rate, Minimum received, Price impact, Provider and the fees.
      metrics: [
        {
          id: "minimum-received",
          label: t("Minimum received"),
          value: `${formatQuoteAmount(quote.minimumOutputAmount)} ${outputAsset.symbol}`,
        },
        {
          id: "price-impact",
          label: t("Price impact"),
          value: `${fixedDigits(priceImpactPct, 2)}%`,
          tone: priceImpactPct >= HIGH_PRICE_IMPACT_PCT ? "danger" : "default",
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
      platformFeeLabel: feeUsdLabel(quote.feeAmount * inputPriceUsd),
      networkCostLabel: (() => {
        // A quote that states no cost (Uniswap on Sepolia) shows the chain's gas for a swap, as every action does (B1e).
        const stated = swapNetworkCostLabel(quote, inputPriceUsd, exact)
        return stated === "—" && gasCostLabel ? gasCostLabel : stated
      })(),
      // High impact: the amber button names it and Review keeps the "I understand" tick; no red box (reasons on the button, #12).
      risk: null,
      blockedReason: networkGuard.blockedReason,
      validationErrors: [],
      warnings: [],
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
    priceImpactPct,
    quote,
    swap,
    t,
    validation,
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
    // Safety parity with /swap: never submit on the wrong network, and require an
    // explicit acknowledgement for a high price-impact swap. (#24)
    // On another chain the same click asks the wallet to switch first; a rejected switch just stops, like a cancel.
    if (networkGuard.isWrongNetwork && !(await networkGuard.switchToTarget())) return
    if (priceImpactPct >= HIGH_PRICE_IMPACT_PCT && !acceptedPriceImpact) return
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
        execute: async () => {
          if (approvalRequired) {
            const approval = await swap.approve(inputAsset.id, validation.amount)
            if (approval.status !== "approval_confirmed") {
              throw new Error(approval.failureReason ?? t("Approval failed."))
            }
          }
          const transaction = await swap.executeSwap(quote)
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
        // One small swap receipt: Sold, Received and the hash; no second rows card or barcode (S7, S46).
        compactReceipt: true,
        primaryCtaLabel: t("View wallet"),
        primaryCtaHref: "/portfolio?tab=wallet",
        secondaryCtaLabel: t("Swap again"),
        receiptContext: {
          verb: t("Sold"),
          amountUsd: validation.amount * inputPriceUsd,
          amountLabel: `${formatQuoteAmount(validation.amount)} ${inputAsset.symbol}`,
          rateLabel: t("Received"),
          rateValue: `${formatQuoteAmount(received)} ${outputAsset.symbol}`,
          marketValue: quote.provider,
          // Carry the real quote fee so the inline receipt matches the estimate
          // and the permalink receipt instead of a hash-derived amount.
          platformFeeUsd: quote.feeAmount * inputPriceUsd,
        },
      })
      setStage("success")
    } catch (error) {
      // Every failure reads the same: the review again with the amounts kept, and the failure notice under its buttons.
      const message = error instanceof Error ? error.message : ""
      if (/user rejected|user denied|rejected the request|cancelled in wallet/i.test(message)) reportWalletCancelled(true)
      else reportActionFailure(actionErrorMessage(error, t("Swap failed.")))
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
    previewUi,
    priceImpactPct,
    quote,
    quoteReviewable,
    reviewPreviewUi,
    swap,
    t,
    validation,
  ])

  const resetSwap = useCallback(() => {
    // Back to a fresh Home: Sell on the default token (ETH), never empty.
    setInputAssetId(DEFAULT_SELL_ASSET_ID)
    setOutputAssetId("")
    setAmount("")
    setQuoted(null)
    setReviewPreviewUi(null)
    setSuccessUi(null)
    setOutcome(null)
    setAcceptedPriceImpact(false)
    setStage("configure")
  }, [])

  // Guests keep the quote form but are sent to the dashboard onboarding instead of review.
  const accessCta = useTransactAccessCta()
  // A guest has no wallet: no balance line at all, never "Balance: 0" (empty-states spec, section 5).
  const guest = useTransactAccess() === "guest"
  const accessLabel = accessCta.label
  // No quote for the amount: a transient failure ("Try again") or a pair no venue quotes.
  // A guest's estimate needs both prices: without one Buy reads "Not available", never "0" for the amount typed.
  const unpricedForGuest =
    guest && Boolean(inputAssetId && outputAssetId) && Number(amount) > 0 && !(inputPriceUsd > 0 && outputPriceUsd > 0)
  const quoteFailed = quoteState === "error" || quoteState === "unsupported" || unpricedForGuest
  const inputAmount = Number(amount)
  const oracleEstimate = accessLabel && inputAsset && outputAsset && inputAsset.id !== outputAsset.id &&
    /^\d*(?:\.\d+)?$/.test(amount.trim()) && Number.isFinite(inputAmount) && inputAmount > 0 &&
    Number.isFinite(inputPriceUsd) && inputPriceUsd > 0 && Number.isFinite(outputPriceUsd) && outputPriceUsd > 0
    ? (inputAmount * inputPriceUsd) / outputPriceUsd
    : null
  // Buy and the quote line hold steady while the next quote loads: never "0", never a vanishing row (Josue, 22 Dec).
  const steady = useSteadySwapDisplay({
    pairKey: inputAssetId && outputAssetId ? `${inputAssetId}>${outputAssetId}` : null,
    quoteAmount,
    quotedOutput: quote?.estimatedOutputAmount ?? null,
    quotedInput: quote ? quoteAmount : null,
    loading: quoteState === "loading",
    inputPriceUsd,
    outputPriceUsd,
    preview: quoteReviewable ? previewUi : null,
  })
  const steadyOutput = steady.outputAmount ?? oracleEstimate
  const fallbackConversion =
    inputAsset && outputAsset && quoteAmount !== null && quoteAmount > 0 && steadyOutput !== null && steadyOutput > 0
      ? `1 ${inputAsset.symbol} = ${formatQuoteAmount(steadyOutput / quoteAmount)} ${outputAsset.symbol}`
      : null
  const outputAmount = steady.outputAmount ?? oracleEstimate

  // A guest has no balance to fall short of: the line states the fee of the amount typed, as the wallet's would.
  const restriction =
    !guest &&
    !validation.valid && inputAsset && validation.reason !== "invalid_amount" && validation.reason !== "unsupported_asset"
      ? swapRestrictionLabel(validation.reason, inputAsset, t, formatAmount, NATIVE_GAS_RESERVE_ETH)
      : null

  // The card's only text is its main button (`swapButtonState`, shared with /swap and the Swap tabs). With Sell
  // prefilled it asks for the Buy token first: a wallet without ETH sees "Select token" before "Insufficient ETH".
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
    priceImpactPct: quoteReviewable ? priceImpactPct : 0,
    actionLabel: t("Review"),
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
          // No title inside the action card (B21).
          hideHeader
          preview={(reviewPreviewUi ?? previewUi)!}
          // Both sides of the swap, as on /swap and the Swap tabs (C14).
          buy={
            quote && outputAsset
              ? {
                  label: t("Buy"),
                  amount: formatQuoteAmount(quote.estimatedOutputAmount),
                  assetSymbol: outputAsset.symbol,
                  approxUsdLabel: exact(quote.estimatedOutputAmount * outputPriceUsd),
                }
              : undefined
          }
          primaryLabel={t("Swap")}
          onPrimary={() => void submitSwap()}
          onSecondary={() => setStage("configure")}
          primaryPending={isPending}
          amountVariant="raised"
          confirmationGate={
            quote && priceImpactPct >= HIGH_PRICE_IMPACT_PCT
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
                      // The Swap page's Max: the exact chain balance, less the ETH gas reserve in base units. With
                      // nothing to fill (an ineligible balance, or ETH under its reserve) the field stays as it is.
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
                    : exact(outputAmount * outputPriceUsd)
                }
                readOnly
                aside={
                  outputAssetId ? null : (
                    <QuickPickIcons
                      items={quickPickAssets(swappableAssets, inputAssetId)}
                      onPick={(assetId) => setOutputAssetId(assetId)}
                    />
                  )
                }
                tone="inset"
              />
              {!quote && oracleEstimate !== null ? (
                <p className="px-1 pt-1.5 text-xs text-muted-foreground">Estimate at oracle prices</p>
              ) : null}
            </div>
          </div>

          {outcome ? (
            <div className="rounded-radius-xl border border-danger/30 bg-danger/10 p-4 text-[14px] text-foreground">
              {outcome.message}
            </div>
          ) : null}

          <ActionMainButton
            state={buttonState}
            vars={{ symbol: inputAsset?.symbol, pct: impactPctLabel(priceImpactPct) }}
          />

          {/* Below the button, so the quote landing never moves it (as on Uniswap). */}
          {restriction ? (
            // An amount the button refuses ("Insufficient ETH") sends nothing, so it charges nothing: the resting $0.00
            // fee, as on /swap and a refused Earn or Borrow amount, never the refused amount's fee once its quote lands
            // (QA, 23 Dec, Trade: "Insufficient ETH · 1 ETH = 4.44 AAPL · Avana fee $15.25").
            <div className={cn(ACTION_INSET_CLASS, "py-1.5 text-[13px] leading-5 tabular-nums text-foreground")}>
              <ActionCostLine conversion={fallbackConversion} fee={exact(0)} cost={gasCostLabel} />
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
                fee={quote ? feeUsdLabel(quote.feeAmount * inputPriceUsd) : null}
                cost={gasCostLabel}
              />
            </div>
          ) : (
            // Before a buy token or an amount: the fee and the gas still show, as on every other action (Josue, 22 Dec).
            <div className={cn(ACTION_INSET_CLASS, "py-1.5 text-[13px] leading-5 tabular-nums text-foreground")}>
              <ActionCostLine fee={exact(0)} cost={gasCostLabel} />
            </div>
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
          assets={sellableAssets}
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
  return (
    <SwapStyleField label={label} tone={tone} aside={aside} className="py-3">
      {/* Row sizing mirrors the shared ActionAmountCard (borrow/repay/claim/remove) exactly —
          no min-heights — so the Swap Sell/Buy cards are the SAME height as the other tabs'
          cards and there's no card-size shift when switching tabs. (#9) */}
      <div className="mt-1.5 flex items-center justify-between gap-3 max-[360px]:flex-col max-[360px]:items-start">
        <div className="min-w-0 flex-1">
          <input
            // The typed amount with the viewer's decimal separator ("0,5" in German); the quote is already written out.
            value={readOnly ? amount : localizeDecimalInput(amount)}
            readOnly={readOnly}
            onChange={(event) => onAmountChange?.(typedAmount(event.target.value, asset?.decimals))}
            inputMode="decimal"
            // h-[1em] makes the <input> size to its line box exactly like the borrow tab's
            // amount <div>, so the Sell/Buy cards are the SAME height as the borrow cards and
            // there's no card-size shift when toggling home tabs. (#9)
            className={`h-[1em] w-full min-w-0 border-0 bg-transparent p-0 text-[clamp(1.5rem,4vw,2rem)] font-normal leading-none tracking-[-0.02em] outline-none placeholder:text-muted-foreground/80 ${
              amount && amount !== "0" ? "text-foreground" : "text-muted-foreground/80"
            }`}
            placeholder="0"
            aria-label={label}
          />
        </div>
        <button
          type="button"
          onClick={onOpenAssetPicker}
          className={assetPillClass({ empty: !asset })}
        >
          {/* Accessible name = "Sell asset: <visible text>" so it contains what is on screen. */}
          <span className="sr-only">{`${label} asset: `}</span>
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
              // The empty pill reads as /swap's does ("Select asset"); the button under it keeps "Select token".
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
            // The padding is hit area only (28px): its own ellipsis would clip a `tap-area` box.
            className="-my-1 max-w-[12rem] shrink-0 truncate py-1 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {t("Balance")}: <span className="text-foreground">{showDollarAmounts ? balanceLabel : BALANCE_MASK}</span>
          </button>
        ) : null}
      </div>
    </SwapStyleField>
  )
}
