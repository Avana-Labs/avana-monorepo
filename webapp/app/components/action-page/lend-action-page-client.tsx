"use client"

import { withExecutedAmount } from "@/app/lib/action-system/executed-amount"
import { useKeptDraft } from "@/app/lib/action-system/use-kept-draft"
import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import { isAddress } from "viem"
import { feeActionForKind } from "@/app/lib/fees/front-end-fee"
import { useFrontendFeeRules } from "@/app/lib/fees/use-frontend-fee-rules"
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react"
import { useRouter } from "next/navigation"
import { useCurrency } from "@/app/lib/currency/use-currency"
import { useWarmActionWallet } from "@/app/lib/web3/wallet-gate"
import { useMarketsLoadState } from "@/app/lib/avana-session/use-markets-load-state"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useAvanaIdentity, useLendSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { getWalletBalanceForLendMarket } from "@/app/lib/lend-system/wallet-balances"
import type { LendTransactionPreview } from "@/app/lib/lend-system/contracts"
import { estimateLendPreview } from "@/app/lib/action-system/lend-estimate"
import { resolveRequestedLendMarketId } from "@/app/lib/lend-system/market-ids"
import type { ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { getActionDescriptor, actionPagePath } from "@/app/lib/action-system/contracts"
import { replaceActionAddress } from "@/app/lib/action-system/action-links"
import {
  lendDepositMax,
  sandboxDepositAmount,
  mapLendDepositPreviewToActionUi,
  mapLendWithdrawPreviewToActionUi,
  lendWithdrawCloses,
} from "@/app/lib/action-system/adapters/lend-preview-mapper"
import { mapBorrowSuccessToActionUi } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { actionReturnParams, useActionClose } from "@/app/components/action-page/action-close"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionSelectStage } from "@/app/components/action-page/action-select-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import {
  ActionLoadingPanel,
  ActionSessionUnavailable,
  shouldShowActionSessionLoading,
} from "@/app/components/action-page/action-session-loading"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { sameWalletSteps, type WalletStep } from "@/app/lib/routers/wallet-steps"
import { isSandboxPage, useIsSandbox } from "@/app/lib/network-mode/client"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import { dashboardHrefForProduct, successDashboardCtaLabel } from "@/app/lib/action-system/dashboard-routing"
import { lendDepositSelectItems, lendWithdrawSelectItems } from "@/app/lib/action-system/resolve-lend-context"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { formatLendMarketDropdownSublabel, formatLendMarketValueLabel } from "@/app/lib/lend-system/market-labels"
import {
  formatActionAmount,
  formatActionUsd,
} from "@/app/lib/action-system/formatters"
import { isConfigureVisibleStage, isSubmittingStage, reviewStageTitle } from "@/app/lib/action-system/stage-machine"
import { parsePositiveActionAmount, maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useActionStep } from "@/app/components/action-page/action-page-tabs"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import { SWAP_HREF } from "@/app/lib/action-system/swap-address"

/** What a deposit had earned when it was withdrawn, for the receipt: the review's live figure, frozen at `now`. No row under a cent ("Earned $0.00"). */
export function withdrawEarnedRows(metrics: ActionPreviewUi["metrics"], now = Date.now()) {
  const earnings = metrics.find((row) => row.id === "earnings")
  if (!earnings) return []
  const live = earnings.liveUsd
  const years = live?.anchorMs != null ? Math.max(0, now - live.anchorMs) / (365 * 24 * 3600 * 1000) : 0
  const value = live ? formatActionUsd(live.before.baseUsd + years * live.before.ratePerYearUsd) : (earnings.before ?? earnings.value)
  return value ? [{ id: "earned", label: earnings.label, value }] : []
}

/** A before → after row reads where it ended, as a receipt names the health factor after a borrow; the interest earned is the review's live figure, frozen at `now`. */
export function lendReceiptRows(
  preview: Pick<ActionPreviewUi, "metrics" | "marketValue">,
  now = Date.now(),
  { closed = false }: { closed?: boolean } = {},
) {
  const row = (metric: ActionPreviewUi["metrics"][number]) => {
    if (metric.id === "earnings") return withdrawEarnedRows([metric], now)
    const value = (metric.after ?? metric.value)?.trim().replace(/\s*\([^)]*\)$/, "")
    return value ? [{ id: metric.id, label: metric.label, value }] : []
  }
  // A closed position has no balance left to state.
  const shown = preview.metrics.filter(
    (metric) => metric.id !== "risk-premium" && !(closed && metric.id === "supplied-remaining"),
  )
  const market = preview.marketValue?.trim()
  return [
    ...shown.filter((metric) => metric.priority !== "detail").flatMap(row),
    ...(market ? [{ id: "market", label: "Market", value: market }] : []),
    ...shown.filter((metric) => metric.priority === "detail").flatMap(row),
  ]
}

export function LendActionPageClient({
  kind,
  closeHref = "/earn",
  embedded = false,
  sidebar = false,
  layout = "default",
  initialAssetId,
  initialMarketId,
  initialAmount = "",
}: {
  kind: "deposit" | "withdraw"
  closeHref?: string
  embedded?: boolean
  sidebar?: boolean
  layout?: "default" | "home"
  initialAssetId?: string
  initialMarketId?: string
  initialAmount?: string
}) {
  const descriptor = getActionDescriptor("lend", kind)
  useFrontendFeeRules()
  const router = useRouter()
  const closeAction = useActionClose(closeHref, embedded)
  const { exact } = useCurrency()
  const { t } = useTranslation()
  const { walletId } = useAvanaIdentity()
  useWarmActionWallet(!embedded)
  const session = useLendSessionContext()
  const isSandbox = useIsSandbox()
  const priceFor = useCanonicalPriceFor()
  const depositItems = useMemo(
    () => (kind === "deposit" ? lendDepositSelectItems(session, walletId) : []),
    [kind, session, walletId],
  )
  const withdrawItems = useMemo(
    () => (kind === "withdraw" ? lendWithdrawSelectItems(session, walletId) : []),
    [kind, session, walletId],
  )
  // A lend market is "available" whenever it exists in the catalog or session. An unknown initial id (stale link) is treated as "no initial market" so the user lands on the picker instead of a "Market unavailable" dead-end.
  const requestedMarketId = initialMarketId ?? initialAssetId
  const validInitialMarketId = resolveRequestedLendMarketId(session.state.markets, requestedMarketId)
  // On Sepolia the markets arrive after the first render: a requested market is unknown only once they are in. Before that the page shows its loading card, never the picker it would then swap for the form.
  const marketsKnown = Object.keys(session.state.markets).length > 0
  const hasInvalidInitialMarket = Boolean(requestedMarketId) && !validInitialMarketId && marketsKnown
  const awaitingRequestedMarket = Boolean(requestedMarketId) && !validInitialMarketId && !marketsKnown
  const [marketId, setMarketId] = useKeptDraft(`lend:${kind}:${initialMarketId ?? initialAssetId ?? ""}:market`, 
    // GHO only when no market was asked for: a requested one that is not found never becomes another token.
    () => validInitialMarketId ?? (kind === "deposit" && !requestedMarketId ? "gho" : ""),
  )
  const [stage, setStage] = useActionStage<ActionStage>(() => {
    if (embedded) return "configure"
    if (hasInvalidInitialMarket) return "select"
    if (kind === "withdraw" && !validInitialMarketId && !awaitingRequestedMarket) return "select"
    if (awaitingRequestedMarket) return "configure"
    if (kind === "deposit" && !validInitialMarketId) return "select"
    return "configure"
  })
  const appliedLateMarket = useRef(Boolean(validInitialMarketId))
  useLayoutEffect(() => {
    if (appliedLateMarket.current || !validInitialMarketId) return
    appliedLateMarket.current = true
    setMarketId(validInitialMarketId)
    setStage((current) => (current === "select" ? "configure" : current))
  }, [validInitialMarketId])
  // The markets are in and the requested one is not among them (a stale link): the picker, as before.
  useLayoutEffect(() => {
    if (embedded || appliedLateMarket.current || !hasInvalidInitialMarket) return
    appliedLateMarket.current = true
    setStage((current) => (current === "configure" ? "select" : current))
  }, [embedded, hasInvalidInitialMarket])
  const { successUi, setSuccessUi, outcome, setOutcome, isPending, submit, blockWrongNetwork } = useActionSubmit({
    setStage,
    fallbackMessage: "Unable to sign the transaction",
  })
  // The prompts the send in flight planned: a batch turned down since Review is planned again at Confirm.
  const [sentSteps, setSentSteps] = useState<WalletStep[] | null>(null)
  const [amount, setAmount] = useKeptDraft(`lend:${kind}:${initialMarketId ?? initialAssetId ?? ""}:amount`, initialAmount)
  const deferredAmount = useDeferredValue(amount)
  const previewKey = JSON.stringify([amount, marketId, walletId, kind])
  const [previewResult, setPreviewResult] = useState<{
    key: string
    value: ActionPreviewUi | null
    estimated?: boolean
  } | null>(null)
  const shownPreview = previewResult?.key === previewKey ? previewResult.value : null
  const previewEstimated = Boolean(shownPreview && previewResult?.estimated)
  const previewUi = previewEstimated ? null : shownPreview
  const networkGuard = useActionNetworkGuard()
  const networkGuardRef = useRef(networkGuard)
  networkGuardRef.current = networkGuard

  const market = useMemo(
    () => (marketId ? (session.state.markets[marketId] ?? null) : null),
    [marketId, session.state.markets],
  )
  const marketLoad = useMarketsLoadState(!embedded || !!market, 0)
  const step = useActionStep()
  const assetPriceUsd = market ? (priceFor(market.asset.symbol) ?? market.assetPriceUsd) : 0

  const depositAssetOptions = useMemo(() => {
    if (kind !== "deposit") return undefined
    const options = Object.values(session.state.markets)
      .filter((entry) => getWalletBalanceForLendMarket(session.state, walletId, entry) > 0)
      .map((entry) => {
        const balance = getWalletBalanceForLendMarket(session.state, walletId, entry)
        const price = priceFor(entry.asset.symbol) ?? entry.assetPriceUsd
        return {
          usd: price ? balance * price : 0,
          id: entry.marketId,
          label: entry.asset.symbol,
          symbol: entry.asset.symbol,
          sublabel: formatLendMarketDropdownSublabel(entry.asset.symbol, t),
          balanceLabel: formatActionAmount(balance, entry.asset.symbol),
          balanceUsdLabel: price ? formatActionUsd(balance * price, { exact: true }) : undefined,
        }
      })
    options.sort((a, b) => b.usd - a.usd)
    return options.length > 1 ? options.map(({ usd: _usd, ...option }) => option) : undefined
  }, [kind, session.state, walletId, priceFor, t])

  useLayoutEffect(() => {
    if (embedded || kind !== "withdraw" || initialMarketId || marketId) return
    if (withdrawItems.length === 1) {
      router.replace(actionPagePath("lend", "withdraw", { market: withdrawItems[0]!.id, ...actionReturnParams() }))
      return
    }
    if (withdrawItems.length > 1) setStage("select")
  }, [embedded, initialMarketId, kind, marketId, router, withdrawItems])

  const adoptedMarketId = useRef(validInitialMarketId)
  useLayoutEffect(() => {
    if (!validInitialMarketId || adoptedMarketId.current === validInitialMarketId) return
    adoptedMarketId.current = validInitialMarketId
    setMarketId(validInitialMarketId)
    if (!embedded) setStage("configure")
  }, [embedded, validInitialMarketId])

  const position = useMemo(
    () =>
      Object.values(session.state.positions).find(
        (entry) => entry.walletId === walletId && entry.marketId === market?.marketId && entry.status === "active",
      ),
    [market?.marketId, session.state.positions, walletId],
  )

  // The Convex ledger materializes earned interest lazily. Use the same supply-time anchor as the dashboard's My Deposits counter so a fresh server snapshot does not render accrued earnings as $0 until the next ledger write.
  const accrualSinceMs = useMemo(() => {
    const anchors = [
      position?.openedAt,
      ...session.transactionHistory
        .filter((entry) => {
          const kind = entry.kind as string
          const status = entry.status as string
          return (
            entry.marketId === market?.marketId &&
            (kind === "deposit" || kind === "supply") &&
            (status === "success" || status === "confirmed")
          )
        })
        .map((entry) => entry.timestamp),
    ].filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value > 0)
    return anchors.length > 0 ? Math.min(...anchors) : null
  }, [market?.marketId, position?.openedAt, session.transactionHistory])

  useEffect(() => {
    if (!market) return
    let cancelled = false
    const key = JSON.stringify([deferredAmount, marketId, walletId, kind])
    const setPreviewUi = (value: ActionPreviewUi | null) => setPreviewResult({ key, value })
    const typed = parsePositiveActionAmount(deferredAmount)
    if (typed == null) {
      setPreviewUi(null)
      return
    }
    const parsed =
      isSandbox && kind === "deposit"
        ? sandboxDepositAmount(typed, getWalletBalanceForLendMarket(session.state, walletId, market), assetPriceUsd)
        : typed

    if (kind === "withdraw" && !position) {
      if (isAddress(walletId) && !session.positionsLoaded) {
        setPreviewUi(null)
        return
      }
      setPreviewUi({
        allowed: false,
        amountLabel: `${parsed} ${market.asset.symbol}`,
        amountUsdLabel: exact(parsed * assetPriceUsd),
        rateLabel: t("Withdrawal"),
        rateValue: "—",
        marketLabel: t("Market"),
        marketValue: formatLendMarketValueLabel(market.asset.symbol, t),
        balanceLabel: t("Deposited"),
        balanceValue: "0",
        maxAmount: 0,
        metrics: [],
        platformFeeLabel: "",
        risk: null,
        blockedReason: t("No deposited position found for this market."),
        validationErrors: [t("No deposited position found for this market.")],
        warnings: [],
      })
      return
    }

    const action =
      kind === "deposit"
        ? ({
            type: "deposit" as const,
            walletId,
            marketId: market.marketId,
            depositAmount: parsed,
            walletBalance: getWalletBalanceForLendMarket(session.state, walletId, market),
          } as const)
        : ({
            type: "withdraw" as const,
            walletId,
            marketId: market.marketId,
            positionId: position!.positionId,
            withdrawAmount: parsed,
          } as const)

    const mapPreview = (preview: LendTransactionPreview) =>
      kind === "deposit"
        ? mapLendDepositPreviewToActionUi(preview, {
            symbol: market.asset.symbol,
            amount: parsed,
            marketLabel: formatLendMarketValueLabel(market.asset.symbol, t),
            balanceAmount: getWalletBalanceForLendMarket(session.state, walletId, market),
            rewardsApy: market.rewardsApy,
            riskPremiumApy: market.riskPremiumApy,
            assetPriceUsd,
          })
        : mapLendWithdrawPreviewToActionUi(preview, {
            symbol: market.asset.symbol,
            amount: parsed,
            marketLabel: formatLendMarketValueLabel(market.asset.symbol, t),
            balanceAmount: position?.currentSuppliedAmount ?? 0,
            assetPriceUsd,
            accrualSinceMs,
            liveAccrual: true,
            supplyApy: market.supplyApy,
            riskPremiumApy: market.riskPremiumApy,
          })
    const intent = session.createIntent(action)
    const spendable =
      kind === "deposit"
        ? getWalletBalanceForLendMarket(session.state, walletId, market)
        : (position?.currentSuppliedAmount ?? 0)
    if (!isSandbox && isAddress(walletId) && session.positionsLoaded && parsed <= spendable) {
      const supplied = position?.currentSuppliedAmount ?? 0
      setPreviewResult((current) =>
        current?.key === key && current.value
          ? current
          : {
              key,
              estimated: true,
              value: mapPreview(
                estimateLendPreview(intent, {
                  kind,
                  amount: parsed,
                  supplied,
                  principal: position?.principalAmount ?? supplied,
                  priceUsd: assetPriceUsd,
                  apy: market.totalApy ?? 0,
                  availableLiquidity: market.availableLiquidity ?? 0,
                }),
              ),
            },
      )
    }
    void session
      .previewTransaction(intent)
      .then((preview) => {
        if (cancelled) return
        // The review reads the gas of the calls this intent sends, live (network-cost.ts), once it opens.
        const estimateNetworkGas = session.estimateNetworkGas
        const mapped = mapPreview(preview)
        setPreviewUi(mapped && estimateNetworkGas ? { ...mapped, liveGas: () => estimateNetworkGas(preview.intent) } : mapped)
      })
      .catch(() => {
        if (!cancelled) setPreviewUi(null)
      })
    return () => {
      cancelled = true
    }
  }, [accrualSinceMs, deferredAmount, assetPriceUsd, isSandbox, kind, market, marketId, position, session, walletId])

  useLayoutEffect(() => {
    // Editing inputs after a failed submit clears the stale error banner and returns to configure so the CTA is actionable again instead of stuck showing the old error.
    setOutcome(null)
    setStage((prev) => (prev === "error" ? "configure" : prev))
  }, [amount, marketId])

  const canGoBackToSelect = useMemo(() => {
    if (embedded) return false
    if (initialMarketId) return false
    if (kind === "withdraw") return withdrawItems.length > 1
    if (kind === "deposit") return depositItems.length > 1
    return false
  }, [depositItems.length, embedded, initialMarketId, kind, withdrawItems.length])
  // Balance shown on the amount card (and the click-to-max source) — surfaced directly so it's visible before any amount is typed, not only once a preview exists.
  const spendableBalanceAmount = useMemo(() => {
    if (!market) return 0
    return kind === "deposit"
      ? getWalletBalanceForLendMarket(session.state, walletId, market)
      : (position?.currentSuppliedAmount ?? 0)
  }, [kind, market, position, session.state, walletId])
  const spendableBalanceLabel = kind === "deposit" ? "Balance" : "Deposited"
  const spendableBalanceValue = market ? formatActionAmount(spendableBalanceAmount, market.asset.symbol, 4) : undefined

  // Max fills the relevant balance: wallet balance for deposit, max withdrawable for withdraw. previewUi.maxAmount is the capped figure once a preview exists; fall back to the raw balance so Max works before an amount is entered.
  const handleMax = useCallback(() => {
    const max =
      previewUi?.maxAmount ??
      (kind === "deposit" ? lendDepositMax(spendableBalanceAmount, assetPriceUsd) : spendableBalanceAmount)
    if (max == null || max <= 0) return
    // Floor to the token's display precision so the fill never rounds above the balance and trips "insufficient".
    setAmount(maxFillAmount(max, tokenInputDecimals(assetPriceUsd)))
  }, [assetPriceUsd, kind, previewUi?.maxAmount, spendableBalanceAmount])

  const handleBack = useCallback(() => {
    if (stage === "review") {
      setStage("configure")
      setOutcome(null)
      return
    }
    if (stage === "configure" && canGoBackToSelect) {
      router.replace(actionPagePath("lend", kind, actionReturnParams()))
      return
    }
    closeAction()
  }, [canGoBackToSelect, closeAction, kind, router, stage])

  const handlePrimary = useCallback(async () => {
    if (stage === "success") {
      router.push(successUi?.primaryCtaHref ?? dashboardHrefForProduct("lend"))
      return
    }
    if (stage === "configure") {
      if (!market || !previewUi?.allowed) return
      setStage("review")
      return
    }
    if (stage !== "review" && stage !== "error") return // allow in-place retry from error
    if (!market || !previewUi?.allowed) return
    if (await blockWrongNetwork(networkGuardRef.current)) return

    await submit(async () => {
      const typed = parsePositiveActionAmount(amount)
      if (typed == null) throw new Error(t("Enter a valid amount"))
      const parsed =
        isSandbox && kind === "deposit"
          ? sandboxDepositAmount(typed, getWalletBalanceForLendMarket(session.state, walletId, market), assetPriceUsd)
          : typed
      const action =
        kind === "deposit"
          ? {
              type: "deposit" as const,
              walletId,
              marketId: market.marketId,
              depositAmount: parsed,
              walletBalance: getWalletBalanceForLendMarket(session.state, walletId, market),
            }
          : {
              type: "withdraw" as const,
              walletId,
              marketId: market.marketId,
              positionId: position!.positionId,
              withdrawAmount: parsed,
            }
      const intent = session.createIntent(action)
      const preview = await session.previewTransaction(intent)
      if (!preview.allowed) throw new Error(preview.validationErrors[0] ?? t("Action unavailable"))
      const executionPreviewUi =
        kind === "deposit"
          ? mapLendDepositPreviewToActionUi(preview, {
              symbol: market.asset.symbol,
              amount: parsed,
              marketLabel: formatLendMarketValueLabel(market.asset.symbol, t),
              balanceAmount: getWalletBalanceForLendMarket(session.state, walletId, market),
              rewardsApy: market.rewardsApy,
              riskPremiumApy: market.riskPremiumApy,
              assetPriceUsd,
            })
          : mapLendWithdrawPreviewToActionUi(preview, {
              symbol: market.asset.symbol,
              amount: parsed,
              marketLabel: formatLendMarketValueLabel(market.asset.symbol, t),
              balanceAmount: position?.currentSuppliedAmount ?? 0,
              assetPriceUsd,
              // Same accrual as the review, so the receipt does not drop to the un-accrued $0.
              accrualSinceMs,
              liveAccrual: true,
              supplyApy: market.supplyApy,
              riskPremiumApy: market.riskPremiumApy,
            })

      setSentSteps(preview.walletSteps ?? null)
      const simulated = isSandboxPage()
      const result = await runActionSubmitFlow({
        simulated,
        needsAllowance: kind === "deposit",
        onStage: setStage,
        timeoutMs: 0,
        execute: async (follow) => session.executeTransaction(preview.intent, follow),
      })

      if (result.receipt.status !== "success") throw new Error(result.receipt.error ?? t("Transaction failed"))
      // Withdrawing it all closes the position: the receipt says so, with what came back and the interest, never an APY or a zero balance.
      const closed = kind === "withdraw" && lendWithdrawCloses(preview)
      const receiptPreviewUi = withExecutedAmount(executionPreviewUi, result.receipt.executedAmount, { symbol: market.asset.symbol, priceUsd: assetPriceUsd, digits: 4 })
      setSuccessUi({
        // The Swap's one small receipt: the amount, its rate and the hash; no barcode or rows card.
        compactReceipt: true,
        receiptRows: lendReceiptRows(executionPreviewUi, Date.now(), { closed }),
        ...mapBorrowSuccessToActionUi({
          title: closed ? "Position closed" : `${descriptor.primaryVerb} successful`,
          receiptHash: result.receipt.hash ?? null,
          receiptChainId: market.chainId,
          metrics: executionPreviewUi.metrics,
          href: dashboardHrefForProduct("lend"),
          primaryCtaLabel: successDashboardCtaLabel("lend"),
          preview: closed ? { ...receiptPreviewUi, rateLabel: "", rateValue: "" } : receiptPreviewUi,
          verb: descriptor.primaryVerb,
          feeAction: feeActionForKind(kind),
          feeIncluded: result.receipt.feeIncluded,
        }),
      })
      setStage("success")
    })
  }, [
    amount,
    assetPriceUsd,
    closeHref,
    descriptor.primaryVerb,
    exact,
    submit,
    blockWrongNetwork,
    isSandbox,
    kind,
    market,
    position,
    previewUi,
    router,
    session,
    stage,
    successUi,
    t,
    walletId,
  ])

  if (shouldShowActionSessionLoading(session.isHydrated)) {
    return (
      <ActionPageShell
        title={descriptor.title}
        closeHref={closeHref}
        mode={embedded ? "embedded" : "page"}
        density={sidebar ? "sidebar" : "default"}
        hideTitle={embedded || sidebar}
        hideClose={embedded}
        flowHeaderStage={!embedded ? stage : undefined}
      >
        <ActionLoadingPanel label={descriptor.primaryVerb} page={!embedded} />
      </ActionPageShell>
    )
  }

  // A direct detail visit mounts before its asynchronous catalog has hydrated.
  const awaitingBalance = isAddress(walletId) && !session.positionsLoaded
  if (!market && stage !== "select")
    return marketLoad === "failed" ? (
      <ActionSessionUnavailable />
    ) : (
      <ActionPageShell
        title={descriptor.title}
        closeHref={closeHref}
        mode={embedded ? "embedded" : "page"}
        density={sidebar ? "sidebar" : "default"}
        hideTitle={embedded || sidebar}
        hideClose={embedded}
        flowHeaderStage={!embedded ? stage : undefined}
      >
        <ActionLoadingPanel label={descriptor.primaryVerb} page={!embedded} />
      </ActionPageShell>
    )

  // One frame from form to receipt: the page title stays put at every stage, never swapped for a review heading.
  const hideTitle = embedded
  const isHomeLayout = embedded && layout === "home"

  return (
    <ActionPageShell
      mode={embedded ? "embedded" : "page"}
      density={sidebar ? "sidebar" : isHomeLayout ? "home" : "default"}
      title={descriptor.title}
      hideTitle={hideTitle}
      hideClose={embedded}
      closeHref={closeHref}
      flowHeaderStage={!embedded ? stage : undefined}
    >
      {stage === "select" && !embedded ? (
        <ActionSelectStage
          items={kind === "withdraw" ? withdrawItems : depositItems}
          loading={isAddress(walletId) && !session.positionsLoaded}
          sectionLabel={kind === "withdraw" ? t("Your positions") : t("Supported assets")}
          searchPlaceholder={t("Search tokens")}
          emptyTitle={kind === "withdraw" ? STATUS_LINES.noDepositsFound : STATUS_LINES.noTokens}
          emptyDescription={kind === "withdraw" ? STATUS_LINES.depositFirst : STATUS_LINES.getTokensFirst}
          onSelect={(id) => {
            router.replace(actionPagePath("lend", kind, { market: id, ...actionReturnParams() }))
          }}
        />
      ) : null}

      {isSubmittingStage(stage) ? (
        <ActionProcessingStage
          verb={descriptor.primaryVerb}
          preview={previewUi && sentSteps && !sameWalletSteps(sentSteps, previewUi.walletSteps) ? { ...previewUi, walletSteps: sentSteps } : previewUi}
          closeHref={closeHref}
          stage={stage}
        />
      ) : null}

      {stage === "review" && previewUi ? (
        <ActionReviewStage
          title={reviewStageTitle(descriptor.primaryVerb)}
          leadBeforeAfter
          hideHeader
          amountLabel={descriptor.primaryVerb}
          preview={previewUi}
          primaryLabel={descriptor.primaryVerb}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          primaryPending={isPending}
          blockedReason={networkGuard.blockedReason}
          networkCost={kind === "deposit" ? "lend-deposit" : "lend-withdraw"}
        />
      ) : null}

      {stage === "success" && successUi ? (
        <ActionSuccessStage
          success={successUi}
          closeHref={closeHref}
          networkCost={kind === "deposit" ? "lend-deposit" : "lend-withdraw"}
          onSecondary={
            embedded || sidebar
              ? () => {
                  setSuccessUi(null)
                  setAmount("")
                  setStage("configure")
                }
              : undefined
          }
        />
      ) : null}

      {isConfigureVisibleStage(stage) && market ? (
        <ActionConfigureStage
          networkCost={kind === "deposit" ? "lend-deposit" : "lend-withdraw"}
          stage={stage === "error" ? "configure" : stage}
          verb={descriptor.primaryVerb}
          amount={amount}
          onAmountChange={setAmount}
          preview={shownPreview}
          previewOutdated={previewEstimated}
          emptyReason={
            awaitingBalance
              ? undefined
              : market.status === "paused"
              ? "Market paused"
              : !(assetPriceUsd > 0)
                ? "Price unavailable"
                : kind === "withdraw" && !withdrawItems.some((item) => item.id === market.marketId)
              ? "Nothing to withdraw"
              : kind === "deposit" && spendableBalanceAmount <= 0
                ? "Nothing to deposit"
                : undefined
          }
          nextStep={
            awaitingBalance
              ? null
              : market.status === "paused"
              ? {
                  reason: kind === "withdraw" ? t(STATUS_LINES.withdrawalsPaused) : t(STATUS_LINES.depositsPaused),
                  action: null,
                }
              : !(assetPriceUsd > 0)
                ? {
                    reason: t(STATUS_LINES.noPrice).replace("{symbol}", market.asset.symbol),
                    action: null,
                  }
                : kind === "withdraw" && !withdrawItems.some((item) => item.id === market.marketId)
              ? // A Withdraw form says why it can't run, disabled at any amount: "Deposit USDC" under a Withdraw title,
                { reason: t("Nothing to withdraw"), action: null }
              : kind === "deposit" && spendableBalanceAmount <= 0
                ? {
                    action: { label: t("Swap for {symbol}").replace("{symbol}", market.asset.symbol), ...step("swap", SWAP_HREF) },
                  }
                : null
          }
          assetSymbol={market.asset.symbol}
          amountDecimals={market.asset.decimals}
          assetOptions={sidebar ? undefined : depositAssetOptions}
          selectedAssetId={market.marketId}
          onAssetSelect={(id) => {
            setMarketId(id)
            setAmount("")
            // The full page's address follows the asset the form now holds, so a reload opens it again.
            if (!embedded && !sidebar) replaceActionAddress(actionPagePath("lend", kind, { market: id, ...actionReturnParams() }))
          }}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          secondaryHref={canGoBackToSelect ? undefined : closeHref}
          canGoBack={canGoBackToSelect}
          isPending={isPending}
          outcome={outcome}
          homeLayout={isHomeLayout}
          singlePrimaryCta={sidebar}
          hideAssetSelector={isHomeLayout && Boolean(initialMarketId)}
          showBalance
          balanceLabel={spendableBalanceLabel}
          balanceValue={awaitingBalance ? undefined : spendableBalanceValue}
          onMax={awaitingBalance ? undefined : handleMax}
        />
      ) : null}
    </ActionPageShell>
  )
}
