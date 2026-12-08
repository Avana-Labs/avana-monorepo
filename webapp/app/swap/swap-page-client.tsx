"use client"

import { maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { effectiveSlippageBps, useAppSettings } from "@/app/lib/settings/app-settings"
import { DEFAULT_SELL_ASSET_ID, defaultSellAssetId } from "@/app/lib/swap-system/default-sell-asset"
import { TRANSACT_ACCESS_HREF, useTransactAccess, useTransactAccessCta } from "@/app/lib/transact-access"
import dynamic from "next/dynamic"

import { useCallback, useEffect, useMemo, useState } from "react"
import { SwapAssetIcon } from "@/app/swap/swap-asset-icon"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionSessionLoading } from "@/app/components/action-page/action-session-loading"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { SwapStyleField } from "@/app/components/action-page/swap-style-field"
import { ActionFooter } from "@/app/components/action-page/action-amount-card"
import {
  NATIVE_GAS_RESERVE_ETH,
  SWAP_ASSETS,
  SWAP_CHAIN_ID,
  getMaxSwapInputAmount,
  getMaxSwapInputText,
  swapQuoteAmount,
  validateSwapInputAmount,
  type SwapRestrictionReason,
} from "@/app/lib/swap-system"
import { usdPriceImpactPct } from "@/app/lib/swap-system/providers/cow-swap"
import { swapSuccessMetrics } from "@/app/lib/swap-system/swap-receipt"
import { useSwapSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import type { ActionPreviewUi, ActionStage, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import type { SwapQuote } from "@/app/lib/swap-system"
import { swapQuoteKey } from "@/app/lib/swap-system/quote-types"
import {
  quoteFailureStatus,
  quoteStateOf,
  SWAP_RESTRICTION_STATUS,
  slippageValueLabel,
  swapNetworkCostLabel,
  swapPrimaryLabel,
  type SwapQuoteState,
} from "@/app/lib/swap-system/swap-labels"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { ActionStatusLine } from "@/app/components/action-page/action-status-line"
import { SwapQuoteSummary } from "@/app/components/action-page/action-metrics"
import { formatTokenAmount } from "@/app/lib/format"

const ActionReviewStage = dynamic(
  () => import("@/app/components/action-page/action-review-stage").then((mod) => mod.ActionReviewStage),
  { loading: ActionSessionLoading },
)

const ActionSuccessStage = dynamic(
  () => import("@/app/components/action-page/action-success-stage").then((mod) => mod.ActionSuccessStage),
  { loading: ActionSessionLoading },
)

const SwapAssetPickerDialog = dynamic(() =>
  import("./swap-asset-picker-dialog").then((mod) => mod.SwapAssetPickerDialog),
)

type SwapPageClientProps = {
  initialFrom?: string
  initialTo?: string
  returnHref?: string
  /** A detail page's Swap tab: the form inside the page's action panel, with no title, step header or second button. */
  embedded?: boolean
}

function fallbackOutput(inputAssetId: string) {
  return inputAssetId === "usdc" ? "eth" : "usdc"
}

function isSwappableAsset(assetId: string) {
  return SWAP_ASSETS.some((asset) => asset.id === assetId && asset.isSwapEnabled && !asset.isLpToken)
}

/**
 * The tokens the form starts on. A page that names what to buy (a market's Swap tab, `/swap?to=`) buys it, and sells
 * the token it names when that differs, else the default Sell token (`from: null`). A page that names only what to
 * sell buys USDC, or ETH for USDC. The Swap page on its own starts on ETH, like the homepage, with Buy empty.
 */
function initialAssets(initialFrom?: string, initialTo?: string): { from: string | null; to: string } {
  if (initialTo) return { from: initialFrom && initialFrom !== initialTo ? initialFrom : null, to: initialTo }
  if (initialFrom) return { from: initialFrom, to: fallbackOutput(initialFrom) }
  return { from: DEFAULT_SELL_ASSET_ID, to: "" }
}

const formatAmount = (value: number) => formatTokenAmount(value)

/** The status line for an amount the swap rules reject (`SWAP_RESTRICTION_STATUS`), with its limit filled in. */
function swapValidationMessage(
  reason: SwapRestrictionReason,
  asset: (typeof SWAP_ASSETS)[number],
  t: (key: string) => string,
) {
  const limit =
    reason === "below_minimum"
      ? `${asset.minimumSwapAmount.toLocaleString(undefined, { maximumFractionDigits: 8 })} ${asset.symbol}`
      : reason === "above_maximum"
        ? `${formatAmount(asset.maximumSwapAmount)} ${asset.symbol}`
        : reason === "insufficient_native_gas"
          ? formatAmount(NATIVE_GAS_RESERVE_ETH)
          : ""
  return t(SWAP_RESTRICTION_STATUS[reason]).replace("{amount}", limit).replace("{symbol}", asset.symbol)
}

export function SwapPageClient({
  initialFrom,
  initialTo,
  returnHref = "/",
  embedded = false,
}: SwapPageClientProps) {
  const { t } = useTranslation()
  const { exact } = useCurrency()
  const swap = useSwapSessionContext()
  const networkGuard = useActionNetworkGuard()
  const canonicalPriceFor = useCanonicalPriceFor()
  const swappableAssets = SWAP_ASSETS.filter((asset) => asset.isSwapEnabled && !asset.isLpToken)
  const [initial] = useState(() => initialAssets(initialFrom, initialTo))
  // The Sell token the user picked (or the page named). Until then Sell follows `defaultSellAssetId`, which never
  // repeats the Buy token and settles on the wallet's tokens once its balances load.
  const [pickedInputAssetId, setPickedInputAssetId] = useState<string | null>(initial.from)
  const [outputAssetId, setOutputAssetId] = useState(initial.to)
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
  const inputAssetId = pickedInputAssetId ?? defaultInputAssetId
  // The field starts empty (its placeholder reads 0): only the user's typing or a Balance click fills it.
  const [amount, setAmount] = useState("")
  // Once the user acts on the form, the Sell token stays what they see, even if the wallet's balances move.
  const keepSellAsset = () => setPickedInputAssetId((current) => current ?? inputAssetId)
  // Max slippage comes from Settings in the header only (Josue, 2 Dec 2026: no gear in the form): the value set there,
  // or Auto. A change there quotes again, since it is part of the quote's key.
  const appSettings = useAppSettings()
  const slippageBps = effectiveSlippageBps(appSettings)
  const autoSlippage = appSettings.slippageBps == null
  /** The latest quote and the key of the request it answers (`swapQuoteKey`). */
  const [quoted, setQuoted] = useState<{ key: string; quote: SwapQuote } | null>(null)
  const [quoteState, setQuoteState] = useState<SwapQuoteState>("idle")
  // The failed quote's status ("unsupported", "expired", "error"), for the status line's reason.
  const [quoteFailure, setQuoteFailure] = useState<string | null>(null)
  const [quoteRetry, setQuoteRetry] = useState(0)
  const [stage, setStage] = useState<ActionStage>("configure")
  const [isPending, setIsPending] = useState(false)
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [pickerSide, setPickerSide] = useState<"input" | "output" | null>(null)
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
  const validation = useMemo(
    () =>
      inputBalance
        ? validateSwapInputAmount({
            amountText: amount,
            balance: inputBalance,
            context: { originProduct: "wallet", chainId: SWAP_CHAIN_ID, outputAssetId },
          })
        : ({ valid: false, reason: "insufficient_balance", amount: null, maxAmount: 0 } as const),
    [amount, inputBalance, outputAssetId],
  )
  // The amount Buy is quoted for: the typed number as soon as there is one, even past the balance, so the output shows
  // while the user types (the quote waits 250 ms for the typing to settle). Review still needs a valid amount.
  const quoteAmount = swapQuoteAmount(amount)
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
  // CoW quotes carry no market price: the impact is the USD value out against the USD value in.
  const priceImpactPct = quote ? usdPriceImpactPct(quote, inputPriceUsd, outputPriceUsd) : 0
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
    setQuoteFailure(null)

    const timeout = window.setTimeout(() => {
      void getQuote(request)
        .then((nextQuote) => {
          if (cancelled) return
          if (nextQuote.status === "valid") setQuoted({ key: swapQuoteKey(request), quote: nextQuote })
          else setQuoteFailure(nextQuote.status)
          setQuoteState(quoteStateOf(nextQuote.status))
        })
        .catch(() => {
          if (cancelled) return
          setQuoteFailure("error")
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
    // Max slippage can change in the header's Settings while the review is open: that drops the reviewed quote, so
    // the form comes back and quotes again, and a minimum the user did not review is never signed.
    setStage((current) => (current === "error" || current === "review" ? "configure" : current))
  }, [amount, autoSlippage, inputAssetId, outputAssetId, slippageBps])

  const previewUi = useMemo<ActionPreviewUi | null>(() => {
    if (!quote || !validation.valid || !inputAsset || !outputAsset) return null
    const receiveLabel = `${formatAmount(quote.estimatedOutputAmount)} ${outputAsset.symbol}`
    return {
      allowed: true,
      quoteId: quote.id,
      amountLabel: `${amount} ${inputAsset.symbol}`,
      amountTitle: t("Sell"),
      amountValue: amount,
      assetLabel: inputAsset.symbol,
      assetSymbol: inputAsset.symbol,
      // Review's Sell notional is the gross input value. Fees and price impact are
      // represented by the separate received/minimum-received quote values.
      amountUsd: validation.amount * inputPriceUsd,
      amountUsdLabel: exact(validation.amount * inputPriceUsd),
      rateLabel: t("Rate"),
      rateValue: `1 ${inputAsset.symbol} = ${formatAmount(quote.exchangeRate)} ${outputAsset.symbol}`,
      marketLabel: t("Buy"),
      marketValue: receiveLabel,
      balanceLabel: t("Balance"),
      balanceValue: `${formatAmount(walletBalanceAmount)} ${inputAsset.symbol}`,
      maxAmount,
      // The review's key rows (Josue, 2 Dec 2026): Rate, Minimum received, Price impact, Provider and the fees; the
      // market and the rest open under "Show more".
      metrics: [
        {
          id: "minimum-received",
          label: t("Minimum received"),
          value: `${formatAmount(quote.minimumOutputAmount)} ${outputAsset.symbol}`,
        },
        {
          id: "price-impact",
          label: t("Price impact"),
          value: `${priceImpactPct.toFixed(2)}%`,
          tone: priceImpactPct >= 3 ? "danger" : "default",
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
      platformFeeLabel: exact(quote.feeAmount * inputPriceUsd),
      networkCostLabel: swapNetworkCostLabel(quote, inputPriceUsd, exact),
      risk:
        priceImpactPct >= 3
          ? {
              level: "danger",
              title: t("Large price difference"),
              message: t("You will receive significantly less than the current market value."),
            }
          : null,
      blockedReason: networkGuard.blockedReason,
      validationErrors: [],
      warnings: [],
      // Keep the surfaced steps terse and standard — the same short vocabulary the
      // other actions use — and drop the internal "refresh balances" step, which no
      // other action exposes. (#39)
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
  ])

  // The review's Buy side (C14): what the quote gives, under what it sells, as Uniswap's "You're swapping".
  const reviewBuy =
    quote && outputAsset
      ? {
          label: t("Buy"),
          amount: formatAmount(quote.estimatedOutputAmount),
          assetSymbol: outputAsset.symbol,
          approxUsdLabel: exact(quote.estimatedOutputAmount * outputPriceUsd),
        }
      : undefined

  const submitSwap = useCallback(async () => {
    if (!quote || !previewUi || !validation.valid || !inputAsset || !outputAsset || isPending) return
    if (networkGuard.isWrongNetwork) return
    if (priceImpactPct >= 3 && !acceptedPriceImpact) return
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
        execute: async () => {
          if (approvalRequired) {
            const approval = await swap.approve(inputAsset.id, validation.amount)
            if (approval.status !== "approval_confirmed") {
              throw new Error(approval.failureReason ?? t("Approval failed."))
            }
          }
          const transaction = await swap.executeSwap(executionQuote)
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
        title: t("Swap successful."),
        description: `${amount} ${inputAsset.symbol} ${t("swapped for")} ${formatAmount(received)} ${outputAsset.symbol}.`,
        receiptHash: result.receipt.hash,
        receiptChainId: SWAP_CHAIN_ID,
        metrics: swapSuccessMetrics(previewUi.metrics, result.transaction, t),
        primaryCtaLabel: t("View wallet"),
        primaryCtaHref: "/portfolio?tab=wallet",
        secondaryCtaLabel: t("Swap again"),
        receiptContext: {
          verb: t("Sold"),
          amountUsd: validation.amount * inputPriceUsd,
          amountLabel: `${amount} ${inputAsset.symbol}`,
          rateLabel: t("Received"),
          rateValue: `${formatAmount(received)} ${outputAsset.symbol}`,
          marketValue: executionQuote.provider,
          // Carry the real quote fee so the inline receipt matches the estimate
          // and the permalink receipt instead of a hash-derived amount.
          platformFeeUsd: executionQuote.feeAmount * inputPriceUsd,
        },
      })
      setStage("success")
    } catch (error) {
      setOutcome({ tone: "error", message: error instanceof Error ? error.message : t("Swap failed.") })
      setStage("error")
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
    previewUi,
    priceImpactPct,
    quote,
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
  // One status line right above the button, only when the button can't do the swap (empty-states spec, section 2).
  // A wallet on another chain has none: "Switch to {chain}" already says it (C29).
  // No quote for the amount: a transient failure ("Try again") or a pair no venue quotes.
  const quoteFailed = quoteState === "error" || quoteState === "unsupported"
  const statusLine =
    accessLabel || networkGuard.isWrongNetwork
      ? null
      : !swap.swapsAvailable
        ? t(STATUS_LINES.noSwaps)
        : amount.trim() && inputAsset && !validation.valid && validation.reason
          ? swapValidationMessage(validation.reason, inputAsset, t)
          : quoteFailed
            ? t(quoteFailureStatus(quoteFailure))
            : null
  const primaryLabel = swapPrimaryLabel({
    swapsAvailable: swap.swapsAvailable,
    hasInput: Boolean(inputAsset),
    hasOutput: Boolean(outputAsset),
    hasBalance: Boolean(inputBalance),
    amountValid: validation.valid,
    amountMissing: !validation.valid && "reason" in validation && validation.reason === "invalid_amount",
    quoteState,
  })
  // A line that reads as the button does (an empty wallet's "Insufficient ETH" over "Insufficient ETH") is dropped.
  const primaryText = t(primaryLabel).replace("{symbol}", inputAsset?.symbol ?? "")
  const shownStatus = statusLine && statusLine !== primaryText ? statusLine : null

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
      hideTitle={embedded || stage === "review" || stage === "success" || isTransactionStage}
      hideClose={embedded}
    >
      {isTransactionStage ? (
        <ActionProcessingStage verb="Swap" preview={previewUi} closeHref={returnHref} stage={stage} />
      ) : null}

      {stage === "success" && successUi ? (
        <ActionSuccessStage success={successUi} closeHref={returnHref} onSecondary={resetSwap} />
      ) : null}

      {stage === "review" && previewUi ? (
        <ActionReviewStage
          title={t("Review swap")}
          // A detail page's Swap tab sits under the page's own title: no second heading inside its panel (C14).
          hideHeader={embedded}
          preview={previewUi}
          buy={reviewBuy}
          primaryLabel={t("Swap")}
          onPrimary={() => void submitSwap()}
          onSecondary={() => setStage("configure")}
          primaryPending={isPending}
          confirmationGate={
            quote && priceImpactPct >= 3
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
        <div className="space-y-4">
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
                // Nothing to fill (an empty or ineligible balance, or ETH under its gas reserve): the field stays as
                // it is instead of reading "0" with an error the user did not cause by typing.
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
              tone="raised"
            />

            <SwapAssetField
              label={t("Buy")}
              // A failed quote reads "Not available", never "0" or "$0.00" (spec, section 5).
              amount={quote ? formatAmount(quote.estimatedOutputAmount) : quoteFailed ? "" : "0"}
              readOnly
              assetId={outputAssetId}
              onOpenAssetPicker={() => setPickerSide("output")}
              fiatLabel={
                quote
                  ? exact(quote.estimatedOutputAmount * outputPriceUsd)
                  : quoteFailed
                    ? t("Not available")
                    : exact(0)
              }
              tone="inset"
            />
          </div>
          {/* Once the quote is in: its rate and network cost on one line, the rest one click away (C23). */}
          {previewUi ? <SwapQuoteSummary preview={previewUi} /> : null}
          {outcome ? (
            <div
              className={`rounded-radius-xl border p-4 text-[14px] ${
                outcome.tone === "success"
                  ? "border-brand/30 bg-brand/10 text-foreground"
                  : "border-danger/30 bg-danger/10 text-foreground"
              }`}
            >
              {outcome.message}
            </div>
          ) : null}
          {shownStatus ? <ActionStatusLine>{shownStatus}</ActionStatusLine> : null}
          {/* A guest saw a disabled "Select assets" with no way forward; match the configure stage. One action
              button only: the page's close (x) leaves it (decision 11). */}
          {accessLabel ? (
            <ActionFooter
              primaryLabel={t(accessLabel)}
              primaryHref={TRANSACT_ACCESS_HREF}
              onPrimary={accessCta.onClick}
              secondaryLabel={null}
              sticky={!embedded}
            />
          ) : (
            <ActionFooter
              // A wallet on another chain is asked to switch first; a rejected prompt leaves the button (spec, state 2).
              primaryLabel={
                networkGuard.isWrongNetwork
                  ? t("Switch to {chain}").replace("{chain}", networkGuard.targetShortName)
                  : primaryLabel
              }
              primaryLabelSymbol={inputAsset?.symbol}
              secondaryLabel={null}
              sticky={!embedded}
              primaryDisabled={
                networkGuard.isWrongNetwork
                  ? networkGuard.isSwitching
                  : !swap.swapsAvailable ||
                    !validation.valid ||
                    quoteState === "loading" ||
                    (!quote && quoteState !== "error")
              }
              onPrimary={() => {
                if (networkGuard.isWrongNetwork) {
                  void networkGuard.switchToTarget()
                  return
                }
                if (quoteState === "error") {
                  setQuoteRetry((current) => current + 1)
                  return
                }
                if (previewUi) setStage("review")
              }}
            />
          )}
        </div>
      ) : null}

      {pickerSide !== null ? (
        <SwapAssetPickerDialog
          open={pickerSide !== null}
          onOpenChange={(open) => {
            if (!open) setPickerSide(null)
          }}
          title={pickerSide === "input" ? "Sell" : "Buy"}
          assets={swappableAssets}
          balances={swap.walletBalances}
          selectedAssetId={pickerSide === "input" ? inputAssetId : outputAssetId}
          excludedAssetId={pickerSide === "input" ? outputAssetId : inputAssetId}
          onSelect={(assetId) => {
            if (pickerSide === "input") setPickedInputAssetId(assetId)
            if (pickerSide === "output") setOutputAssetId(assetId)
          }}
        />
      ) : null}
    </ActionPageShell>
  )
}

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
  readOnly?: boolean
}) {
  const asset = SWAP_ASSETS.find((item) => item.id === assetId)
  return (
    <SwapStyleField label={label} tone={tone} className="py-3">
      <div className="mt-1.5 flex min-h-10 items-center justify-between gap-3 max-[360px]:flex-col max-[360px]:items-stretch">
        <div className="min-w-0 flex-1">
          <input
            value={amount}
            readOnly={readOnly}
            onChange={(event) => onAmountChange?.(event.target.value.replace(/[^\d.]/g, ""))}
            inputMode="decimal"
            className={`w-full min-w-0 border-0 bg-transparent p-0 text-[clamp(1.5rem,4vw,2rem)] font-normal leading-none tracking-[-0.04em] outline-none placeholder:text-muted-foreground/80 ${
              amount && amount !== "0" ? "text-foreground" : "text-muted-foreground/80"
            }`}
            placeholder="0"
            aria-label={label}
          />
        </div>
        <button
          type="button"
          onClick={onOpenAssetPicker}
          className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full border border-border bg-surface-raised px-3 text-[14px] font-medium text-foreground hover:bg-surface-hover max-[360px]:self-end"
        >
          {/* Accessible name = "Sell asset: <visible text>" so it contains what is on screen. */}
          <span className="sr-only">{`${label} asset: `}</span>
          {asset ? (
            <span className="inline-flex min-w-0 items-center gap-2">
              <SwapAssetIcon asset={asset} size="pill" />
              <span className="truncate">{asset.symbol}</span>
            </span>
          ) : (
            <span className="truncate text-muted-foreground">Select asset</span>
          )}
          <span aria-hidden className="shrink-0 text-muted-foreground">
            ▾
          </span>
        </button>
      </div>
      <div className="mt-1 flex min-h-5 items-center justify-between gap-3 text-[13px]">
        <span className="min-w-0 truncate text-muted-foreground">{fiatLabel}</span>
        {balanceLabel ? (
          <button
            type="button"
            onClick={onBalanceClick}
            className="max-w-[12rem] shrink-0 truncate text-[13px] text-muted-foreground transition-colors hover:text-foreground"
          >
            Balance: <span className="text-foreground">{balanceLabel}</span>
          </button>
        ) : null}
      </div>
    </SwapStyleField>
  )
}
