"use client"

import { defaultLoopDebtMarket } from "@/app/lib/loop-system/data"
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { ActionPreviewUi, ActionStage, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { actionPagePath, getActionDescriptor } from "@/app/lib/action-system/contracts"
import {
  mapLoopClosePreviewToActionUi,
  mapLoopDeleveragePreviewToActionUi,
  mapLoopPreviewToActionUi,
  loopExecutionCostRow,
  LOOP_LARGE_PRICE_DIFFERENCE_PCT,
} from "@/app/lib/action-system/adapters/loop-preview-mapper"
import { translateLoopMarketLabel } from "@/app/lib/loop-system/market-labels"
import { mapBorrowSuccessToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import {
  ActionSessionLoading,
  shouldShowActionSessionLoading,
} from "@/app/components/action-page/action-session-loading"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { dashboardHrefForProduct, successDashboardCtaLabel } from "@/app/lib/action-system/dashboard-routing"
import { isConfigureVisibleStage, isSubmittingStage, reviewStageTitle } from "@/app/lib/action-system/stage-machine"
import { parsePositiveActionAmount } from "@/app/lib/action-system/amount-input"
import {
  LOOP_ACTION_MIN_LEVERAGE,
  LOOP_ACTION_SLIDER_MAX,
  LOOP_ACTION_SLIDER_STEP,
  getDeleverageLeverageMax,
  getDefaultDeleverageLeverage,
  isDeleverageCloseOnly,
  resolveDefaultLoopLeverage,
  snapLeverageToStep,
} from "@/app/lib/loop-system/leverage-limits"
import { formatActionAmount, formatActionHealthFactor, formatActionUsd } from "@/app/lib/action-system/formatters"
import { formatTokenAmount } from "@/app/lib/format"
import { buildLoopOverCapPreviewUi } from "@/app/lib/loop-system/collateral-limits"
import { ActionPanelHeaderControls, ActionSettingsPopover } from "@/app/components/action-page/action-settings-popover"
import { LOOP_DEFAULT_SLIPPAGE_BPS } from "@/app/lib/loop-system/quote"
import { getAppSettings } from "@/app/lib/settings/app-settings"
import { LoopDebtAssetSelector, LoopPriceDifferenceNotice } from "@/app/components/action-page/loop-action-controls"
import { actionErrorMessage } from "@/app/lib/action-system/blocked-reason"
import { translateLoopMessage } from "@/app/lib/loop-system/messages"
import { useLoopPositionCashflow } from "@/app/lib/loop-system/use-loop-cashflow"
import type { LoopTransactionPreview, LoopTransactionResult } from "@/app/lib/loop-system/contracts"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { NAV_BACK } from "@/app/components/page-transition"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import { SANDBOX_WALLET_ADDRESS } from "@/app/lib/sandbox-mode/identity"
import { useSandboxWalletBalances } from "@/app/lib/sandbox-mode/wallet-balances"
import { SANDBOX_OPENING_PREFIX } from "@/app/lib/sandbox-mode/loop-opening"

/** Below the current leverage by more than this, the leverage screen reduces leverage. */
const LEVERAGE_EPSILON = 0.005

/** Wait this long after the last slider move before quoting: each quote reads the chain and simulates twice. */
const QUOTE_DEBOUNCE_MS = 400

function shortPositionLabel(position: LoopPosition) {
  const key = BigInt(position.positionKey)
  return key < 1_000_000_000_000n ? `#${key.toString()}` : `${position.positionKey.slice(0, 8)}…`
}

/** Reviewed rows the receipt's on-chain rows replace. */
const RECEIPT_REPLACED_METRICS = new Set(["hf", "liquidity-added"])

function receiptMetrics(
  t: (key: string) => string,
  result: LoopTransactionResult,
  market: LoopMarket,
  position: LoopPosition | null,
): ActionSuccessUi["metrics"] {
  const totals = result.totals
  if (!totals) return []
  const units = totals.liquidityChange
  const sign = units < 0n ? "−" : "+"
  const magnitude = units < 0n ? -units : units
  const usdPerLiquidity =
    position && position.liquidity > 0n ? position.collateralValueUsd / Number(position.liquidity) : 0
  const liquidityUsd = Number(magnitude) * usdPerLiquidity
  const healthFactor =
    totals.healthFactor >= 2n ** 255n || totals.finalDebt === 0n
      ? Number.POSITIVE_INFINITY
      : Number(totals.healthFactor) / 1e18
  return [
    {
      id: "liquidity-change",
      label: t("NFT liquidity change"),
      value: `${sign}${magnitude.toLocaleString("en-US")}${liquidityUsd > 0 ? ` (${sign}${formatActionUsd(liquidityUsd)})` : ""}`,
      tone: units < 0n ? "default" : "positive",
      priority: "detail",
    },
    {
      id: "final-debt",
      label: t("Final debt"),
      value: formatActionAmount(Number(totals.finalDebt) / 10 ** market.debt.decimals, market.debt.symbol, 6),
      priority: "detail",
    },
    { id: "hf", label: t("Health factor"), value: formatActionHealthFactor(healthFactor) },
  ]
}

export function LoopActionPageClient({
  kind,
  closeHref = "/loop",
  embedded = false,
  sidebar = false,
  layout = "default",
  initialMarketId,
  initialMarket,
  initialPositionId,
  initialLeverage,
  onRequestClose,
}: {
  kind: "loop" | "deleverage" | "close"
  closeHref?: string
  embedded?: boolean
  sidebar?: boolean
  layout?: "default" | "home"
  initialMarketId?: string
  /** The market a detail page already loaded, so its sidebar works before the markets list arrives. */
  initialMarket?: LoopMarket
  initialPositionId?: string
  initialLeverage?: string
  /** Embedded deleverage hands a close-only position to the Close tab. */
  onRequestClose?: () => void
}) {
  const descriptor = getActionDescriptor("loop", kind)
  const { t } = useTranslation()
  const router = useRouter()
  const session = useLoopSessionContext()
  const isExitKind = kind === "deleverage" || kind === "close"

  useEffect(() => {
    if (initialMarket) session.hydrateMarkets([initialMarket], false)
  }, [initialMarket, session.hydrateMarkets])

  const marketsById = useMemo(() => new Map(session.markets.map((market) => [market.id, market])), [session.markets])
  // Only honor an initial market id that actually exists; an unknown id (stale link) shows the picker instead.
  const validInitialMarketId = initialMarketId && marketsById.has(initialMarketId) ? initialMarketId : undefined
  const initialPool = validInitialMarketId ? marketsById.get(validInitialMarketId)?.poolSlug : undefined
  const poolsWithMarkets = useMemo(() => new Set(session.markets.map((entry) => entry.poolSlug)), [session.markets])
  // Every Loop action runs on a pledged NFT of the LP market. Exit kinds need debt on it; a loop does not.
  const walletPositions = useMemo(
    () =>
      session.positions.filter(
        (position) =>
          poolsWithMarkets.has(position.marketSlug) &&
          (!initialPool || !embedded || position.marketSlug === initialPool) &&
          (!isExitKind || position.debtValueUsd > 0),
      ),
    [embedded, initialPool, isExitKind, poolsWithMarkets, session.positions],
  )
  const [selectedPositionId, setSelectedPositionId] = useState<string | undefined>(initialPositionId)
  const [selectedMarketId, setSelectedMarketId] = useState<string | undefined>(validInitialMarketId)
  const sandbox = useIsSandbox()
  const [openAmount, setOpenAmount] = useState("")
  const realPosition = useMemo(() => {
    const selected = selectedPositionId ? walletPositions.find((entry) => entry.id === selectedPositionId) : undefined
    if (selected) return selected
    const inPool = initialPool ? walletPositions.find((entry) => entry.marketSlug === initialPool) : undefined
    return inPool ?? walletPositions[0] ?? null
  }, [initialPool, selectedPositionId, walletPositions])
  // The Loop market: the selected debt token of the position's LP market, else one it already owes.
  const market = useMemo(() => {
    const chosen = selectedMarketId ? marketsById.get(selectedMarketId) : undefined
    if (chosen && (!realPosition || chosen.poolSlug === realPosition.marketSlug)) return chosen
    if (realPosition) {
      const inPool = session.markets.filter((entry) => entry.poolSlug === realPosition.marketSlug)
      // A debt the account already owes first (its debt is shared), else GHO where the pool offers it.
      return (
        inPool.find((entry) => realPosition.debtReserveIds.includes(entry.debt.reserveId)) ??
        defaultLoopDebtMarket(inPool)
      )
    }
    return (validInitialMarketId ? marketsById.get(validInitialMarketId) : undefined) ?? session.markets[0] ?? null
  }, [marketsById, realPosition, selectedMarketId, session.markets, validInitialMarketId])
  // Sandbox opens a loop from wallet collateral (as the Sandbox engine's Multiply does) when the
  // simulated wallet has no position in this market: the Collateral field then takes a token amount.
  const openingNew = Boolean(
    sandbox && kind === "loop" && market && !walletPositions.some((entry) => entry.marketSlug === market.poolSlug),
  )
  const sandboxBalances = useSandboxWalletBalances(openingNew ? SANDBOX_WALLET_ADDRESS : null)
  const openSymbol = market?.token0.symbol ?? ""
  const openBalance = useMemo(
    () =>
      (sandboxBalances ?? [])
        .filter(
          (row) =>
            row.sourceType === "wallet" &&
            (row.assetId.toLowerCase() === openSymbol.toLowerCase() ||
              row.assetId.toLowerCase().endsWith(`:${openSymbol.toLowerCase()}`)),
        )
        .reduce((sum, row) => sum + row.amount, 0),
    [openSymbol, sandboxBalances],
  )
  const position = useMemo<LoopPosition | null>(() => {
    if (!openingNew || !market) return realPosition
    const amount = parsePositiveActionAmount(openAmount)
    if (amount == null) return null
    return sandboxOpeningPosition(market, amount)
  }, [market, openAmount, openingNew, realPosition])
  /** The LP market's Loop markets: one per pool token the contract can borrow. */
  const debtMarkets = useMemo(
    () => (market ? session.markets.filter((entry) => entry.poolSlug === market.poolSlug) : []),
    [market, session.markets],
  )

  // The collateral picker selects WHICH pledged NFT (an LP pair, never one token) the action runs on.
  const positionOptions = useMemo(() => {
    const options = walletPositions.flatMap((entry) => {
      const entryMarket = session.markets.find((candidate) => candidate.poolSlug === entry.marketSlug)
      if (!entryMarket) return []
      return [
        {
          id: entry.id,
          label: `${entryMarket.pairLabel} · ${shortPositionLabel(entry)}`,
          symbol: entryMarket.token0.symbol,
          borrowSymbol: entryMarket.token1.symbol,
          sublabel: formatActionUsd(entry.collateralValueUsd),
        },
      ]
    })
    if (options.length === 0) return undefined
    return isExitKind || options.length > 1 ? options : undefined
  }, [isExitKind, session.markets, walletPositions])

  // The ruler spans 1x … the market's maximum: below the current leverage it reduces it (deleverage).
  const leverageMin = LOOP_ACTION_MIN_LEVERAGE
  const loopLeverageMax = market
    ? Math.max(
        LOOP_ACTION_MIN_LEVERAGE + LOOP_ACTION_SLIDER_STEP,
        Math.min(LOOP_ACTION_SLIDER_MAX, Math.floor(market.maxLeverage * 100) / 100),
      )
    : LOOP_ACTION_SLIDER_MAX
  const [slippageBps, setSlippageBps] = useState<number | null>(null)
  // Settings → Max slippage is where this action starts; the gear below still changes it for this action only.
  useEffect(() => {
    const preferred = getAppSettings().slippageBps
    if (preferred != null) setSlippageBps(preferred)
  }, [])
  const [priceAck, setPriceAck] = useState(false)
  const defaultLoopLeverage = useMemo(() => {
    if (kind !== "loop") return ""
    const safeDefault = market
      ? resolveDefaultLoopLeverage(market.maxLeverage, undefined, position?.leverage ?? 1)
      : 1.1
    return String(Number(Math.max(leverageMin, Math.min(loopLeverageMax, safeDefault)).toFixed(2)))
  }, [kind, leverageMin, loopLeverageMax, market, position?.leverage])

  const [stage, setStage] = useState<ActionStage>("configure")
  const [leverage, setLeverage] = useState(() =>
    kind === "close" ? "1" : (initialLeverage ?? (kind === "deleverage" ? "" : defaultLoopLeverage)),
  )
  const deferredLeverage = useDeferredValue(leverage)
  const displayLeverage = kind === "deleverage" && parsePositiveActionAmount(leverage) == null ? "1" : leverage
  const [hasUserInput, setHasUserInput] = useState(() => Boolean(initialLeverage))
  const [quote, setQuote] = useState<LoopTransactionPreview | null>(null)
  /** The review shown while an expired quote is refreshed. */
  const [expiredUi, setExpiredUi] = useState<ActionPreviewUi | null>(null)
  const [successUi, setSuccessUi] = useState<ActionSuccessUi | null>(null)
  const [outcome, setOutcome] = useState<{ tone: "error" | "success"; title: string; message: string } | null>(null)
  const [isPending, setIsPending] = useState(false)
  const [quoteExpired, setQuoteExpired] = useState(false)
  const [quoteNonce, setQuoteNonce] = useState(0)
  const cashflow = useLoopPositionCashflow(market, position)

  useEffect(() => {
    if (kind !== "loop" || hasUserInput || !defaultLoopLeverage) return
    setLeverage(defaultLoopLeverage)
  }, [defaultLoopLeverage, hasUserInput, kind])

  useEffect(() => {
    if (kind !== "deleverage" || !position) return
    // Seed the default target ONCE per position; a value the user dragged to wins.
    if (parsePositiveActionAmount(leverage) != null) return
    setLeverage(initialLeverage ?? getDefaultDeleverageLeverage(position.leverage))
  }, [initialLeverage, kind, position?.id])

  useEffect(() => {
    // Snap to the SAME step grid the ruler thumb uses and clamp, so the pill and the projection share one value.
    if (stage !== "configure" && stage !== "review" && stage !== "error") return
    const parsed = parsePositiveActionAmount(leverage)
    if (parsed == null || kind === "close") return
    const max =
      kind === "deleverage" ? getDeleverageLeverageMax(position?.leverage ?? Number.NaN, 0.1) : loopLeverageMax
    const step = kind === "deleverage" ? 0.1 : LOOP_ACTION_SLIDER_STEP
    const next = String(snapLeverageToStep(parsed, leverageMin, max, step))
    if (next !== leverage) setLeverage(next)
  }, [kind, leverage, leverageMin, loopLeverageMax, position?.leverage, stage])

  const marketLabel = market ? translateLoopMarketLabel(t, market.pairLabel, market.debt.symbol) : ""
  const mapQuote = useCallback(
    (preview: LoopTransactionPreview, target: number) => {
      if (!market) return null
      const action = preview.intent.actionType
      if (action === "close")
        return mapLoopClosePreviewToActionUi(preview, { marketLabel, collateralSymbol: market.pairLabel, cashflow, t })
      if (action === "deleverage") {
        return mapLoopDeleveragePreviewToActionUi(preview, {
          marketLabel,
          targetLeverage: target,
          collateralSymbol: market.pairLabel,
          borrowSymbol: market.debt.symbol,
          cashflow,
          t,
        })
      }
      return mapLoopPreviewToActionUi(preview, {
        collateralSymbol: market.pairLabel,
        borrowSymbol: market.debt.symbol,
        marketLabel,
        leverage: target,
        cashflow,
        t,
      })
    },
    [cashflow, market, marketLabel, t],
  )

  // Display only: the mapped review of the quote. Cash flow arriving later re-maps it, never re-quotes it.
  const previewUi = useMemo<ActionPreviewUi | null>(() => {
    if (!quote || !market) return expiredUi
    const target = quote.intent.targetLeverage ?? 1
    if (
      kind === "loop" &&
      market.availableLiquidityUsd != null &&
      quote.amounts.borrowedUsd > market.availableLiquidityUsd &&
      market.debt.priceUsd
    ) {
      return buildLoopOverCapPreviewUi({
        collateralSymbol: market.pairLabel,
        borrowSymbol: market.debt.symbol,
        borrowAmount: quote.amounts.borrowedUsd / market.debt.priceUsd,
        borrowPriceUsd: market.debt.priceUsd,
        marketLabel,
        leverage: target,
        maxBorrowAmount: market.availableLiquidityUsd / market.debt.priceUsd,
        t,
      })
    }
    return mapQuote(quote, target)
  }, [expiredUi, kind, mapQuote, market, marketLabel, quote, t])

  const largePriceDifference = Boolean(quote?.trade && quote.trade.priceDifferencePct > LOOP_LARGE_PRICE_DIFFERENCE_PCT)
  // Moving the ruler under the current leverage turns Loop into Reduce leverage (a deleverage).
  const reducing = kind === "loop" && quote?.intent.actionType === "deleverage"
  const primaryVerb = reducing ? t("Reduce leverage") : descriptor.primaryVerb

  useEffect(() => {
    // Do not re-quote while the reviewed call is being signed or sent: the review is what gets sent.
    if (stage !== "configure" && stage !== "review" && stage !== "error") return undefined
    if (!market || !position) {
      setQuote(null)
      return undefined
    }
    const parsed = parsePositiveActionAmount(kind === "close" ? "1" : deferredLeverage)
    if (parsed == null || (kind === "deleverage" && !hasUserInput)) {
      setQuote(null)
      return undefined
    }
    // On the leverage screen, a target below the current leverage reduces it: a deleverage quote.
    const action = kind === "loop" && parsed < position.leverage - LEVERAGE_EPSILON ? "deleverage" : kind
    // Leaving review for a new target drops the old quote; staying in review keeps it until the fresh one lands.
    let cancelled = false
    const timer = setTimeout(() => {
      const intent = session.createIntent({
        actionType: action,
        marketSlug: market.id,
        positionId: position.id,
        ...(action === "close" ? {} : { targetLeverage: parsed }),
        ...(slippageBps != null ? { slippageBps } : {}),
      })
      void session
        .previewTransaction(intent)
        .then((preview) => {
          if (cancelled) return
          setQuote(preview)
          setExpiredUi(null)
          setPriceAck(false)
        })
        .catch(() => {
          if (!cancelled) setQuote(null)
        })
    }, QUOTE_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // `stage` is read for the guard only: entering review must not re-quote what the LP is about to review.
  }, [
    deferredLeverage,
    hasUserInput,
    kind,
    market,
    position,
    quoteNonce,
    slippageBps,
    session.createIntent,
    session.previewTransaction,
  ])

  useEffect(() => {
    // Editing inputs after a failed submit clears the stale error and returns to configure.
    setOutcome(null)
    setStage((prev) => (prev === "error" ? "configure" : prev))
  }, [kind, leverage, position?.id])

  const handleBack = useCallback(() => {
    if (stage === "review") {
      setStage("configure")
      setOutcome(null)
      setQuoteExpired(false)
      return
    }
    router.push(closeHref, { transitionTypes: [NAV_BACK] })
  }, [closeHref, router, stage])

  const handlePrimary = useCallback(async () => {
    if (stage === "success") {
      router.push(successUi?.primaryCtaHref ?? dashboardHrefForProduct("loop"))
      return
    }
    if (stage === "configure") {
      if (!market || !previewUi?.allowed || !quote?.reviewed) return
      if (largePriceDifference && !priceAck) {
        setOutcome({
          tone: "error",
          title: t("Large price difference"),
          message: translateLoopMessage(t, "Acknowledge the price difference to continue."),
        })
        return
      }
      setQuoteExpired(false)
      setStage("review")
      return
    }
    if (stage !== "review" && stage !== "error") return
    // Send exactly what the review shows. A re-quote here would sign arguments the LP never reviewed.
    const reviewed = quote?.reviewed
    if (!market || !quote || !reviewed || !previewUi?.allowed) return
    if (largePriceDifference && !priceAck) return
    if (isPending) return

    setIsPending(true)
    setOutcome(null)
    try {
      const reviewedUi = previewUi
      const result = await runActionSubmitFlow({
        simulated: isSandboxPage(),
        needsAllowance: false,
        timeoutMs: 0,
        onStage: setStage,
        execute: () =>
          session.executeTransaction(quote.intent, reviewed, quote).then((receipt) => ({
            ...receipt,
            receipt: { status: receipt.status, error: receipt.error ?? null, hash: receipt.hash },
          })),
      })

      if (result.expired) {
        // The deadline passed or the reviewed call no longer simulates: back to review with a fresh quote.
        setQuoteExpired(true)
        setExpiredUi(reviewedUi)
        setQuote(null)
        setStage("review")
        setQuoteNonce((nonce) => nonce + 1)
        return
      }
      if (result.status !== "success")
        throw new Error(translateLoopMessage(t, result.error ?? "The transaction failed."))

      const target = parsePositiveActionAmount(leverage) ?? 1
      const success = mapBorrowSuccessToActionUi({
        title: kind === "close" ? t("Position closed") : t(`${primaryVerb} successful`),
        description:
          kind === "close"
            ? t("Your {symbol} position was fully unwound and collateral withdrawn.").replace(
                "{symbol}",
                market.pairLabel,
              )
            : t("Your loop on {pair} now runs at {leverage}x.")
                .replace("{pair}", market.pairLabel)
                .replace("{leverage}", target.toFixed(2)),
        receiptHash: result.hash || null,
        receiptChainId: result.chainId,
        metrics: [
          ...receiptMetrics(t, result, market, position),
          // The on-chain rows replace the reviewed health factor and liquidity added; the receipt states the fee the
          // batch actually sent in its own row, so the reviewed "Costs" row becomes the execution cost alone.
          ...reviewedUi.metrics.flatMap((row) =>
            RECEIPT_REPLACED_METRICS.has(row.id) ? [] : row.id === "costs" ? [loopExecutionCostRow(quote, t)] : [row],
          ),
        ],
        href: dashboardHrefForProduct("loop"),
        primaryCtaLabel: successDashboardCtaLabel("loop"),
        preview: reviewedUi,
        verb: kind === "close" ? "Close" : primaryVerb,
        feeAction: null,
      })
      // The receipt's fee row: what the batch actually sent (zero when the wallet sent the call alone).
      setSuccessUi(
        success.receiptContext
          ? {
              ...success,
              receiptContext: {
                ...success.receiptContext,
                platformFeeUsd: result.feeIncluded ? quote.platformFee.usd : 0,
              },
            }
          : success,
      )
      setStage("success")
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : "Transaction was cancelled"
      if (process.env.NODE_ENV !== "production") console.error(rawMessage)
      setOutcome({
        tone: "error",
        title: t("Something went wrong"),
        message: actionErrorMessage(error, t("Transaction was cancelled")),
      })
      setStage("error")
    } finally {
      setIsPending(false)
    }
  }, [
    primaryVerb,
    isPending,
    kind,
    leverage,
    market,
    position,
    previewUi,
    quote,
    router,
    session,
    stage,
    successUi,
    t,
    largePriceDifference,
    priceAck,
  ])

  const handleClose = useCallback(() => {
    if (onRequestClose) {
      onRequestClose()
      return
    }
    if (!market || !position) return
    router.push(actionPagePath("loop", "close", { market: market.id, position: position.id, return: closeHref }))
  }, [closeHref, market, onRequestClose, position, router])

  const shellTitle = kind === "loop" ? t("Loop") : kind === "deleverage" ? t("Deleverage") : t("Close position")
  const shellSubtitle =
    kind === "loop"
      ? t("Configure and review your leverage.")
      : kind === "deleverage"
        ? t("Configure and review your unwind.")
        : t("Review the full unwind and collateral withdrawal.")

  if (shouldShowActionSessionLoading(session.isHydrated)) {
    return (
      <ActionPageShell
        title={shellTitle}
        subtitle={shellSubtitle}
        closeHref={closeHref}
        mode={embedded ? "embedded" : "page"}
        density={sidebar ? "sidebar" : "default"}
        hideTitle={embedded || sidebar}
        hideClose={embedded}
        flowHeaderStage={!embedded ? stage : undefined}
      >
        <ActionSessionLoading />
      </ActionPageShell>
    )
  }

  const canClosePosition = kind === "deleverage" && position != null
  const deleverageCloseOnly = kind === "deleverage" && position != null && isDeleverageCloseOnly(position.leverage)
  const hideTitle = embedded || stage === "success" || isSubmittingStage(stage) || stage === "review"
  const isHomeLayout = embedded && layout === "home"
  const shellDensity = sidebar ? "sidebar" : isHomeLayout ? "home" : "default"
  const effectiveLeverageMax = isExitKind
    ? getDeleverageLeverageMax(position?.leverage ?? Number.NaN, 0.1)
    : loopLeverageMax
  const leverageStep = isExitKind ? 0.1 : LOOP_ACTION_SLIDER_STEP
  // The field shows the pledged NFT's Avana value; the action is driven by the leverage ruler.
  const collateralValue = position ? position.collateralValueUsd.toFixed(2).replace(/\.?0+$/, "") : ""
  const collateralUsdLabel = position ? formatActionUsd(position.collateralValueUsd, { exact: true }) : undefined
  const leverageLabel = kind === "deleverage" ? t("Target leverage") : t("Leverage")
  // Under the amount: the debt asset (one of the pool's two tokens) and, for a large price difference, the
  // acknowledgement the review needs. The max slippage sits in the settings gear at the top of the panel.
  const controls =
    market && position ? (
      <div className="mt-3 space-y-3" data-testid="loop-controls">
        <LoopDebtAssetSelector
          markets={debtMarkets}
          selectedId={market.id}
          existingReserveIds={position.debtReserveIds}
          onSelect={(id) => {
            setSelectedMarketId(id)
            setHasUserInput(kind !== "deleverage")
          }}
        />
        {largePriceDifference && quote?.trade ? (
          <LoopPriceDifferenceNotice
            differencePct={quote.trade.priceDifferencePct}
            checked={priceAck}
            onCheckedChange={setPriceAck}
          />
        ) : null}
      </div>
    ) : null
  const openUsdLabel = position && openingNew ? formatActionUsd(position.collateralValueUsd, { exact: true }) : undefined
  const emptyReason =
    walletPositions.length > 0 || openingNew
      ? undefined
      : !session.positionsLoaded
        ? t("Loading wallet position")
        : isExitKind
          ? t("No open position")
          : t("Pledge a Uniswap v4 position in this market to loop.")

  return (
    <ActionPageShell
      mode={embedded ? "embedded" : "page"}
      density={shellDensity}
      title={shellTitle}
      subtitle={shellSubtitle}
      hideTitle={hideTitle}
      hideClose={embedded}
      closeHref={closeHref}
      flowHeaderStage={!embedded ? stage : undefined}
    >
      {isSubmittingStage(stage) ? (
        <ActionProcessingStage verb={primaryVerb} preview={previewUi} closeHref={closeHref} stage={stage} />
      ) : null}

      {stage === "review" && previewUi ? (
        <ActionReviewStage
          title={reviewStageTitle(primaryVerb)}
          subtitle={
            quoteExpired
              ? t("Quote expired. Review the refreshed quote before signing.")
              : t("Confirm the details below before signing.")
          }
          hideHeader={embedded}
          preview={previewUi}
          primaryLabel={primaryVerb}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          primaryPending={isPending}
          blockedReason={quoteExpired && !quote ? t("Quote expired") : null}
          confirmationGate={
            largePriceDifference
              ? {
                  checked: priceAck,
                  onCheckedChange: setPriceAck,
                  label: t("I understand the large price impact."),
                }
              : undefined
          }
        />
      ) : null}

      {stage === "success" && successUi ? <ActionSuccessStage success={successUi} closeHref={closeHref} /> : null}

      {/* The settings gear (max slippage) on the panel's header line, as Uniswap places it; Close has no setting. */}
      {kind !== "close" && isConfigureVisibleStage(stage) && market && position ? (
        <ActionPanelHeaderControls>
          <ActionSettingsPopover
            slippageBps={slippageBps}
            autoSlippageBps={LOOP_DEFAULT_SLIPPAGE_BPS}
            onSlippageChange={setSlippageBps}
          />
        </ActionPanelHeaderControls>
      ) : null}

      {isConfigureVisibleStage(stage) ? (
        <ActionConfigureStage
          stage={stage === "error" ? "configure" : stage}
          verb={primaryVerb}
          inputLabel={t("Collateral")}
          emptyReason={emptyReason}
          amount={openingNew ? openAmount : ""}
          displayAmount={openingNew ? undefined : collateralValue}
          amountUsdLabel={openingNew ? openUsdLabel : collateralUsdLabel}
          onAmountChange={(value) => {
            if (!openingNew) return
            setHasUserInput(true)
            setOpenAmount(value)
          }}
          onMax={openingNew && openBalance > 0 ? () => setOpenAmount(String(openBalance)) : undefined}
          preview={previewUi}
          // The pill names what the field holds, with its icons: the token being deposited when
          // opening, else the pledged LP pair (both tokens' icons), as the position picker lists it.
          assetSymbol={openingNew ? openSymbol : market?.token0.symbol}
          borrowSymbol={openingNew ? undefined : market?.token1.symbol}
          assetLabel={openingNew ? openSymbol : market?.pairLabel}
          assetOptions={openingNew ? undefined : positionOptions}
          selectedAssetId={position?.id}
          onAssetSelect={(id) => {
            setHasUserInput(kind !== "deleverage")
            setSelectedPositionId(id)
            setLeverage(kind === "close" ? "1" : "")
          }}
          multiplier={kind === "close" || deleverageCloseOnly ? undefined : displayLeverage}
          onMultiplierChange={
            kind === "close" || deleverageCloseOnly
              ? undefined
              : (value) => {
                  setHasUserInput(true)
                  setLeverage(value)
                }
          }
          multiplierMin={leverageMin}
          multiplierMax={effectiveLeverageMax}
          multiplierStep={leverageStep}
          multiplierLabel={leverageLabel}
          onPrimary={() => {
            if (deleverageCloseOnly) {
              handleClose()
              return
            }
            void handlePrimary()
          }}
          onSecondary={handleBack}
          secondaryHref={closeHref}
          isPending={isPending}
          outcome={outcome}
          showBalance={openingNew || Boolean(position)}
          balanceLabel={openingNew ? t("Balance") : position ? t("Position") : undefined}
          balanceValue={
            openingNew
              ? formatTokenAmount(openBalance, openSymbol)
              : position
                ? formatActionUsd(position.collateralValueUsd)
                : undefined
          }
          amountReadOnly={!openingNew}
          amountFooter={controls}
          allowAssetSwitchWhenReadOnly
          hideAmountInput={!position && !openingNew}
          amountPlacement="inline"
          homeLayout={isHomeLayout}
          singlePrimaryCta={sidebar || deleverageCloseOnly}
        />
      ) : null}

      {canClosePosition && isConfigureVisibleStage(stage) ? (
        <button
          type="button"
          onClick={handleClose}
          disabled={isPending}
          className={
            deleverageCloseOnly
              ? "mt-3 w-full rounded-radius-lg bg-brand px-4 py-3 text-[15px] font-semibold text-brand-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
              : "mt-3 w-full rounded-radius-lg border border-border/70 px-4 py-3 text-[15px] font-semibold text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-60"
          }
          data-testid="loop-close-position"
        >
          {t("Close position and withdraw collateral")}
        </button>
      ) : null}
    </ActionPageShell>
  )
}

/**
 * A Sandbox loop that does not exist yet: the typed collateral at 1x, no debt. The Sandbox adapter
 * reads the market and amount back from its id and opens it at the chosen leverage.
 */
function sandboxOpeningPosition(market: LoopMarket, amount: number): LoopPosition {
  return {
    id: `${SANDBOX_OPENING_PREFIX}${market.poolSlug}:${amount}`,
    marketSlug: market.poolSlug,
    chainId: market.chainId,
    marketId: market.marketId,
    positionKey: `0x${"0".repeat(64)}`,
    tickLower: market.tickLower,
    tickUpper: market.tickUpper,
    liquidity: 0n,
    collateralValueUsd: amount * (market.token0.priceUsd ?? 0),
    debtValueUsd: 0,
    healthFactor: null,
    collateralFactor: market.collateralFactor,
    leverage: 1,
    debtReserveIds: [],
    sharesAccount: false,
  }
}
