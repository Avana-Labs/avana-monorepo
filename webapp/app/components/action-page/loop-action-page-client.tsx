"use client"

import { fixedDigits, formatMultiple } from "@/app/lib/format"
import { useKeptDraft } from "@/app/lib/action-system/use-kept-draft"
import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import { defaultLoopDebtMarket, loopMarketForBand } from "@/app/lib/loop-system/data"
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useLayoutEffect, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { rememberLoopShellShape } from "@/app/borrow/_detail/sidebars/SidebarShell"
import { useLoopSessionContext } from "@/app/lib/avana-session/avana-sessions-context"
import type { ActionMetricRow, ActionPreviewUi, ActionStage, ActionSuccessUi } from "@/app/lib/action-system/contracts"
import { actionPagePath, getActionDescriptor } from "@/app/lib/action-system/contracts"
import { replaceActionAddress } from "@/app/lib/action-system/action-links"
import {
  mapLoopClosePreviewToActionUi,
  mapLoopDeleveragePreviewToActionUi,
  withChargedFeeToken,
  mapLoopPreviewToActionUi,
  LOOP_LARGE_PRICE_DIFFERENCE_PCT,
  loopBaseBorrowApy,
  loopRiskPremiumLabel,
  withLoopExistingPositionAmount,
} from "@/app/lib/action-system/adapters/loop-preview-mapper"
import { formatLoopPairLabel } from "@/app/lib/loop-system/market-labels"
import { smallTokenFigure } from "@/app/lib/action-system/wallet-flow"
import { mapBorrowSuccessToActionUi, reviewReceiptRows } from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { actionReturnParams, useActionClose } from "@/app/components/action-page/action-close"
import { ActionConfigureStage } from "@/app/components/action-page/action-configure-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import {
  LoopLoadingPanel,
  shouldShowActionSessionLoading,
} from "@/app/components/action-page/action-session-loading"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { isSandboxPage } from "@/app/lib/network-mode/client"
import { dashboardHrefForProduct, successDashboardCtaLabel } from "@/app/lib/action-system/dashboard-routing"
import { isConfigureVisibleStage, isSubmittingStage, reviewStageTitle } from "@/app/lib/action-system/stage-machine"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import { useFrozenMarket } from "@/app/lib/borrow-system/use-frozen-markets"
import {
  parsePositiveActionAmount,
  maxFillAmount,
  tokenInputDecimals,
} from "@/app/lib/action-system/amount-input"
import {
  LOOP_ACTION_MIN_LEVERAGE,
  LOOP_ACTION_SLIDER_MAX,
  LOOP_ACTION_SLIDER_STEP,
  getDeleverageLeverageMax,
  getLoopLeverageMin,
  loopRulerMax,
  loopOpeningLeverage,
  snapLeverageToStep,
} from "@/app/lib/loop-system/leverage-limits"
import { estimateLoopPreview } from "@/app/lib/action-system/loop-estimate"
import { formatActionAmount, formatActionHealthFactor, formatActionPercent, formatActionUsd } from "@/app/lib/action-system/formatters"
import { buildLoopOverCapPreviewUi } from "@/app/lib/loop-system/collateral-limits"
import { LOOP_LEVERAGE_EPSILON, loopQuoteKey, loopQuoteRequest } from "@/app/lib/loop-system/quote-request"
import { useAppSettings } from "@/app/lib/settings/app-settings"
import { LoopDebtAssetSelector, LoopPriceDifferenceNotice } from "@/app/components/action-page/loop-action-controls"
import { translateLoopMessage } from "@/app/lib/loop-system/messages"
import { isPendingReason } from "@/app/lib/routers/send-messages"
import { isWalletCancel } from "@/app/lib/routers/user-rejection"
import { batchRefusals, subscribeBatchRefusals } from "@/app/lib/routers/atomic-batch"
import { useLoopPositionCashflow } from "@/app/lib/loop-system/use-loop-cashflow"
import type { LoopTransactionPreview, LoopTransactionResult } from "@/app/lib/loop-system/contracts"
import type { LoopMarket, LoopPosition } from "@/app/lib/loop-system/types"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useIsSandbox } from "@/app/lib/network-mode/client"
import {
  parseSandboxAdding,
  sandboxLoopMaxUsd,
  sandboxAddingPosition,
  sandboxOpeningPosition,
} from "@/app/lib/sandbox-mode/loop-opening"
import { isStableSymbol } from "@/app/lib/tokens/stable-symbols"
import { LoopDebtCard, loopDebtTokenAmount } from "@/app/components/action-page/loop-debt-card"
import { ActionSelectStage } from "@/app/components/action-page/action-select-stage"
import {
  deleverageRepayInput,
  deleverageTargetForRepayUsd,
  deleverageRepayUsdForTarget,
} from "@/app/lib/loop-system/deleverage-repay"
import { useActionStep } from "@/app/components/action-page/action-page-tabs"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import { useWalletLpPositions } from "@/app/lib/swap-system/use-convex-wallet-balances"
import type { ActionNextStep } from "@/app/components/action-page/action-configure-stage"
import { SWAP_ASSETS } from "@/app/lib/swap-system/catalog"
import type { NetworkCostAction } from "@/app/lib/action-system/network-cost"
import { useAvanaIdentity, useBorrowSessionContextOptional } from "@/app/lib/avana-session/avana-sessions-context"
import { useNetworkMode } from "@/app/lib/network-mode/client"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { isTestNetwork } from "@/app/lib/borrow-system/lp-source"
import { chainBorrowRefs, requestBorrowPositionsRefresh } from "@/app/lib/borrow-system/chain-refs"
import { grantMarketLp } from "@/app/lib/action-system/test-funds-step"
import { swapHref } from "@/app/lib/action-system/swap-address"

/** Deleverage's target-leverage ruler moves in this step, fine enough for a position just above 1x. */
const DELEVERAGE_STEP = 0.01

/** Wait this long after the last slider move before quoting: each quote reads the chain and simulates twice. */
const QUOTE_DEBOUNCE_MS = 250

function shortPositionLabel(position: LoopPosition) {
  const key = BigInt(position.positionKey)
  if (key === 0n) return ""
  return key < 1_000_000_000_000n ? `#${key.toString()}` : `${position.positionKey.slice(0, 8)}…`
}

const LOOP_NETWORK_COST: Readonly<Record<"loop" | "deleverage" | "close", NetworkCostAction>> = {
  loop: "loop-open",
  deleverage: "loop-deleverage",
  close: "loop-close",
}

/** A Loop review with the rows it shows above the health factor. */
type LoopReviewUi = ActionPreviewUi & {
  leadRows?: ActionMetricRow[]
  leadsWithDebt?: boolean
}

/** What Loop's form shows under the collateral, as Review rows above the health factor: the debt the loop leaves, in its token as the Debt field reads it, and the leverage the quote runs at. */
export function loopReviewLeadRows(quote: LoopTransactionPreview, market: LoopMarket): ActionMetricRow[] {
  const debtUsd = quote.allowed ? quote.after.debtValueUsd : quote.before.debtValueUsd
  const collateralBefore = formatActionUsd(quote.before.collateralValueUsd, { exact: true })
  const collateralAfter = formatActionUsd(
    quote.allowed ? quote.after.collateralValueUsd : quote.before.collateralValueUsd,
    { exact: true },
  )
  const debtTokens = (usd: number) => {
    const amount = loopDebtTokenAmount(usd, market.debt.priceUsd, market.debt.symbol)
    // 2 decimals as every token amount ("5,000.00 GHO"): the field's own grouping read "5,000" beside "6,666.67".
    return amount == null ? null : formatActionAmount(Number(amount), market.debt.symbol)
  }
  const debtLabel = (usd: number) => debtTokens(usd) ?? formatActionUsd(usd, { exact: true })
  const debtWithUsd = (usd: number) => {
    const tokens = debtTokens(usd)
    return tokens == null ? formatActionUsd(usd, { exact: true }) : `${tokens} (${formatActionUsd(usd)})`
  }
  const leverage =
    quote.allowed && Number.isFinite(quote.after.leverage) && quote.after.leverage >= 1
      ? quote.after.leverage
      : (quote.intent.targetLeverage ?? 1)
  const debtAfter = debtWithUsd(debtUsd)
  const debtBefore = debtLabel(quote.before.debtValueUsd) === debtLabel(debtUsd) ? debtAfter : debtLabel(quote.before.debtValueUsd)
  const leverageBefore =
    Number.isFinite(quote.before.leverage) && quote.before.leverage >= 1 ? formatMultiple(quote.before.leverage) : formatMultiple(1)
  const leverageAfter = formatMultiple(leverage)
  const equity = (collateralUsd: number, owedUsd: number) =>
    formatActionUsd(Math.max(0, collateralUsd - owedUsd), { exact: true })
  const equityBefore = equity(quote.before.collateralValueUsd, quote.before.debtValueUsd)
  const equityAfter = quote.allowed ? equity(quote.after.collateralValueUsd, quote.after.debtValueUsd) : equityBefore
  const closing = quote.intent.actionType === "close"
  const moved = (before: string, after: string) => (before === after ? after : `${before} → ${after}`)
  return [
    {
      id: "review-collateral",
      label: "Total collateral",
      value: collateralBefore === collateralAfter ? collateralAfter : `${collateralBefore} → ${collateralAfter}`,
      before: collateralBefore,
      after: collateralAfter,
    },
    { id: "review-debt", label: "Debt", value: moved(debtBefore, debtAfter), before: debtBefore, after: debtAfter },
    ...(closing
      ? []
      : [
          { id: "review-leverage", label: "Leverage", value: moved(leverageBefore, leverageAfter), before: leverageBefore, after: leverageAfter },
          { id: "review-equity", label: "Net equity", value: moved(equityBefore, equityAfter), before: equityBefore, after: equityAfter },
        ]),
  ]
}

const LEAD_ROW_RESTATED_METRICS = new Set([
  "position-debt",
  "debt",
  "leverage",
  "position-leverage",
  "net-equity",
  "position-exposure",
  "exposure",
  "debt-repaid",
  "collateral-sold",
])
const CLOSE_RECEIPT_SKIPS = ["minimum-received"]

/** Reviewed rows the receipt's on-chain rows replace. */
const RECEIPT_REPLACED_METRICS = new Set(["hf", "liquidity-added"])

function receiptMetrics(t: (key: string) => string, result: LoopTransactionResult): ActionSuccessUi["metrics"] {
  const totals = result.totals
  if (!totals) return []
  const healthFactor =
    totals.healthFactor >= 2n ** 255n || totals.finalDebt === 0n
      ? Number.POSITIVE_INFINITY
      : Number(totals.healthFactor) / 1e18
  // The receipt reads like Swap, Deposit and Borrow: the reviewed rows with the executed health factor, no raw NFT liquidity units or extra detail rows.
  return [{ id: "hf", label: t("Health factor"), value: formatActionHealthFactor(healthFactor), rawAfter: healthFactor }]
}

/**
 * What an unwind did on chain, from its `UnwindExecuted` totals and the transfers to the wallet: the debt it repaid,
 * the debt left, the leverage that leaves and the tokens that came back. Null for a loop, a Sandbox action or a
 * receipt without totals, which keep the reviewed figures.
 */
export function unwindReceiptFigures(
  result: Pick<LoopTransactionResult, "totals">,
  market: Pick<LoopMarket, "token0" | "token1" | "debt">,
  quote: Pick<LoopTransactionPreview, "after"> & Partial<Pick<LoopTransactionPreview, "fees">>,
): { repaid: number | null; debtAfter: number; debtAfterUsd: number | null; leverage: number | null; received: string | null } | null {
  const totals = result.totals
  if (!totals || totals.repaid === undefined) return null
  const units = (amount: bigint, decimals: number) => Number(amount) / 10 ** decimals
  const debtAfter = units(totals.finalDebt, market.debt.decimals)
  const debtAfterUsd = market.debt.priceUsd ? debtAfter * market.debt.priceUsd : null
  // The liquidity removed is fixed by the reviewed call, so the collateral left is the review's; the debt is the chain's.
  const collateral = quote.after.collateralValueUsd
  const leverage =
    debtAfterUsd != null && collateral > 0 && collateral - debtAfterUsd > 0 ? collateral / (collateral - debtAfterUsd) : null
  const tokens = [market.debt, market.token0, market.token1]
  // The fee leaves the wallet after the transfers in, so what is kept is net of it, as the review's "You receive".
  const feeLeft = new Map<string, number>()
  for (const fee of quote.fees ?? []) feeLeft.set(fee.symbol, (feeLeft.get(fee.symbol) ?? 0) + Math.max(0, fee.amount))
  const received = (totals.received ?? []).flatMap(({ token, amount }) => {
    const known = tokens.find((entry) => entry.address.toLowerCase() === token.toLowerCase())
    const gross = known ? units(amount, known.decimals) : 0
    const fee = known ? Math.min(gross, feeLeft.get(known.symbol) ?? 0) : 0
    if (known && fee > 0) feeLeft.set(known.symbol, (feeLeft.get(known.symbol) ?? 0) - fee)
    const value = gross - fee
    return known && value > 1e-9 ? [smallTokenFigure(value, known.symbol)] : []
  })
  return {
    repaid: units(totals.repaid, market.debt.decimals),
    debtAfter,
    debtAfterUsd,
    leverage,
    received: received.length ? [...new Set(received)].join(" + ") : null,
  }
}

/** A receipt's Debt and Net equity rows, from the debt the chain left. */
function onChainLeadRow(
  row: ActionMetricRow,
  onChain: NonNullable<ReturnType<typeof unwindReceiptFigures>>,
  market: Pick<LoopMarket, "debt">,
  quote: Pick<LoopTransactionPreview, "after">,
): ActionMetricRow {
  if (row.id === "review-debt") {
    const after = formatActionAmount(onChain.debtAfter, market.debt.symbol, 2)
    return { ...row, value: after, after }
  }
  if (row.id === "review-equity" && onChain.debtAfterUsd != null) {
    const after = formatActionUsd(Math.max(0, quote.after.collateralValueUsd - onChain.debtAfterUsd), { exact: true })
    return { ...row, value: after, after }
  }
  return row
}

export function LoopActionPageClient({
  kind,
  closeHref = "/leverage",
  embedded = false,
  sidebar = false,
  layout = "default",
  initialMarketId,
  initialMarket,
  initialPositionId,
  initialLeverage,
  initialAmount,
  onRequestClose,
}: {
  kind: "loop" | "deleverage" | "close"
  closeHref?: string
  embedded?: boolean
  sidebar?: boolean
  layout?: "default" | "home"
  initialMarketId?: string
  initialMarket?: LoopMarket
  initialPositionId?: string
  initialLeverage?: string
  initialAmount?: string
  onRequestClose?: () => void
}) {
  const descriptor = getActionDescriptor("loop", kind)
  const { t } = useTranslation()
  const router = useRouter()
  const closeAction = useActionClose(closeHref, embedded)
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
  const walletPositions = useMemo(
    () =>
      session.positions
        .filter(
          (position) =>
            poolsWithMarkets.has(position.marketSlug) &&
            (!initialPool || !embedded || position.marketSlug === initialPool) &&
            (!isExitKind || position.debtValueUsd > 0),
        )
        .sort((a, b) => b.collateralValueUsd - a.collateralValueUsd),
    [embedded, initialPool, isExitKind, poolsWithMarkets, session.positions],
  )
  const [selectedPositionId, setSelectedPositionId] = useState<string | undefined>(initialPositionId)
  const [selectedMarketId, setSelectedMarketId] = useKeptDraft<string | undefined>(`loop:${kind}:${initialMarketId ?? initialPositionId ?? ""}:market`, validInitialMarketId)
  const sandbox = useIsSandbox()
  const [openAmount, setOpenAmount] = useKeptDraft(`loop:${kind}:${initialMarketId ?? initialPositionId ?? ""}:amount`, () => (kind === "loop" && initialAmount && Number(initialAmount) > 0 ? initialAmount : ""))
  // The market picked on the picker (or in the link) pins its pool: a position elsewhere never stands in for it.
  const pinnedPool = (selectedMarketId ? marketsById.get(selectedMarketId)?.poolSlug : undefined) ?? initialPool
  const realPosition = useMemo(() => {
    const selected = selectedPositionId ? walletPositions.find((entry) => entry.id === selectedPositionId) : undefined
    if (selected) return selected
    const inPinnedPool = pinnedPool ? walletPositions.find((entry) => entry.marketSlug === pinnedPool) : undefined
    // A loop held in the pinned pool with no debt keeps the page on it (nothing to close) and never falls back to another loop: Close on ETH/USDT at 1.00x closed cbBTC/WBTC.
    const heldInPinnedPool = pinnedPool ? session.positions.some((entry) => entry.marketSlug === pinnedPool) : false
    if (pinnedPool && (inPinnedPool || heldInPinnedPool || !isExitKind || embedded)) return inPinnedPool ?? null
    return walletPositions[0] ?? null
  }, [embedded, isExitKind, pinnedPool, selectedPositionId, session.positions, walletPositions])
  const priceFor = useCanonicalPriceFor()
  const listedMarket = useMemo(() => {
    const chosen = selectedMarketId ? marketsById.get(selectedMarketId) : undefined
    if (chosen && (!realPosition || chosen.poolSlug === realPosition.marketSlug)) return chosen
    if (realPosition) {
      const inPool = session.markets.filter((entry) => entry.poolSlug === realPosition.marketSlug)
      return (
        inPool.find((entry) => realPosition.debtReserveIds.includes(entry.debt.reserveId)) ??
        defaultLoopDebtMarket(inPool)
      )
    }
    return (validInitialMarketId ? marketsById.get(validInitialMarketId) : undefined) ?? session.markets[0] ?? null
  }, [marketsById, realPosition, selectedMarketId, session.markets, validInitialMarketId])
  const market = useMemo(() => {
    if (!listedMarket || (listedMarket.debt.priceUsd ?? 0) > 0) return listedMarket
    const priceUsd = priceFor(listedMarket.debt.symbol)
    return priceUsd && priceUsd > 0 ? { ...listedMarket, debt: { ...listedMarket.debt, priceUsd } } : listedMarket
  }, [listedMarket, priceFor])
  const openingNew = Boolean(
    sandbox && kind === "loop" && market && !walletPositions.some((entry) => entry.marketSlug === market.poolSlug),
  )
  const adding = Boolean(sandbox && kind === "loop" && market && realPosition && !openingNew)
  // An LP held at 1x has no loop yet: the page opens on it as on a new loop, at the market's opening leverage and quoted.
  const firstLeverage = kind === "loop" && realPosition != null && realPosition.leverage <= 1 + LOOP_LEVERAGE_EPSILON
  const opensQuoted = openingNew || firstLeverage
  const { reason: frozenReason, pending: frozenPending } = useFrozenMarket(
    "loop",
    kind,
    realPosition?.marketSlug ?? market?.poolSlug,
  )
  const takesAmount = openingNew || adding
  const openBudget = takesAmount && market ? session.openingBudgetUsd(market) : null
  const openBudgetUsd = openBudget ?? 0
  const addUsd = adding ? parsePositiveActionAmount(openAmount) : null
  const position = useMemo<LoopPosition | null>(() => {
    if (adding && realPosition) return addUsd != null ? sandboxAddingPosition(realPosition, addUsd) : realPosition
    if (!openingNew || !market) return realPosition
    const amountUsd = parsePositiveActionAmount(openAmount)
    if (amountUsd == null) return null
    return sandboxOpeningPosition(market, amountUsd)
  }, [addUsd, adding, market, openAmount, openingNew, realPosition])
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
          label: shortPositionLabel(entry)
            ? `${entryMarket.pairLabel} · ${shortPositionLabel(entry)}`
            : `${entryMarket.pairLabel} LP`,
          symbol: entryMarket.token0.symbol,
          borrowSymbol: entryMarket.token1.symbol,
          // Its value and health factor, as every position picker shows them.
          sublabel:
            entry.healthFactor != null
              ? `${formatActionUsd(entry.collateralValueUsd)} · ${t("HF")} ${formatActionHealthFactor(entry.healthFactor)}`
              : formatActionUsd(entry.collateralValueUsd),
        },
      ]
    })
    if (options.length === 0) return undefined
    return isExitKind || options.length > 1 ? options : undefined
  }, [isExitKind, session.markets, t, walletPositions])

  // The ruler spans 1x … the highest leverage the market allows (its public maximum, collateral factor and minimum health factor): it never offers, and the quote never asks for, a leverage past it.
  const leverageMin =
    adding && position && addUsd != null ? getLoopLeverageMin(position.leverage) : LOOP_ACTION_MIN_LEVERAGE
  // The quote runs in the position's own band (`loopMarketForBand`): the ruler stops where that band's quote does.
  const quotedMarket = market && position ? (loopMarketForBand(market, position.marketId) ?? market) : market
  const loopLeverageMax = quotedMarket ? loopRulerMax(quotedMarket) : LOOP_ACTION_SLIDER_MAX
  // The header's Settings → Max slippage sets it, and a change there re-quotes at once, as on Swap.
  const slippageBps = useAppSettings().slippageBps
  const [priceAck, setPriceAck] = useState(false)
  const defaultLoopLeverage = useMemo(() => {
    if (kind !== "loop") return ""
    const leverageBase = opensQuoted ? null : adding ? realPosition : position
    // A new loop opens at `loopOpeningLeverage`. The max stays the slider's end.
    const safeDefault = leverageBase
      ? leverageBase.leverage
      : market
        ? loopOpeningLeverage(market)
        : 1.1
    return String(Number(Math.max(leverageMin, Math.min(loopLeverageMax, safeDefault)).toFixed(2)))
  }, [adding, kind, leverageMin, loopLeverageMax, market, opensQuoted, position?.leverage, realPosition?.leverage])

  const [stage, setStage] = useActionStage<ActionStage>(() =>
    !embedded && !initialMarketId && !initialPositionId ? "select" : "configure",
  )
  const { successUi, setSuccessUi, outcome, setOutcome, isPending, submit } = useActionSubmit({
    setStage,
    fallbackMessage: "Transaction failed",
  })
  const [leverage, setLeverage] = useKeptDraft(`loop:${kind}:${initialMarketId ?? initialPositionId ?? ""}:leverage`, () =>
    kind === "close" ? "1" : (initialLeverage ?? (kind === "deleverage" ? "" : defaultLoopLeverage)),
  )
  useLayoutEffect(() => {
    if (embedded || initialPositionId || !initialMarketId || !session.marketsLoaded || validInitialMarketId) return
    setStage((current) => (current === "configure" ? "select" : current))
  }, [embedded, initialMarketId, initialPositionId, session.marketsLoaded, validInitialMarketId])
  const deferredLeverage = useDeferredValue(leverage)
  const [hasUserInput, setHasUserInput] = useKeptDraft(`loop:${kind}:${initialMarketId ?? initialPositionId ?? ""}:touched`, () => Boolean(initialLeverage))
  const [repayInput, setRepayInput] = useState("")
  const [quoted, setQuoted] = useState<{ key: string; preview: LoopTransactionPreview } | null>(null)
  const quote = quoted?.preview ?? null
  /** The review shown while an expired quote is refreshed. */
  const [expiredUi, setExpiredUi] = useState<LoopReviewUi | null>(null)
  const [quoteExpired, setQuoteExpired] = useState(false)
  const [quoteNonce, setQuoteNonce] = useState(0)
  // A batch the wallet turned down: back on Review the quote is planned again, so a retry shows the prompts that come instead.
  const refusals = useSyncExternalStore(subscribeBatchRefusals, batchRefusals, () => 0)
  const quotedRefusals = useRef(refusals)
  useEffect(() => {
    if (refusals === quotedRefusals.current || (stage !== "configure" && stage !== "review" && stage !== "error")) return
    quotedRefusals.current = refusals
    setQuoteNonce((nonce) => nonce + 1)
  }, [refusals, stage])
  const cashflow = useLoopPositionCashflow(market, adding ? realPosition : position)
  // A quote is reviewed and signed only while it answers them: a changed amount or target keeps Review disabled until its own quote lands (a stale quote once repaid 10x the typed debt).
  const requested = useMemo(
    () => loopQuoteRequest({ kind, market, position, leverage, hasUserInput, openingNew: opensQuoted, slippageBps }),
    [hasUserInput, kind, leverage, market, opensQuoted, position, slippageBps],
  )
  const requestedKey = requested ? loopQuoteKey(requested) : null
  const quoteCurrent = quoted != null && quoted.key === requestedKey
  // While the chain's quote for these inputs is read, the page's own arithmetic stands in: the debt and the health factor follow the slider at once.
  const estimate = useMemo(
    () =>
      quoteCurrent || !requested || !market || !position
        ? null
        : estimateLoopPreview(session.createIntent(requested), market, position),
    [market, position, quoteCurrent, requested, sandbox, session.createIntent],
  )
  const shownQuote = estimate ?? quote
  const requestedKeyRef = useRef(requestedKey)
  useEffect(() => {
    requestedKeyRef.current = requestedKey
  }, [requestedKey])

  useEffect(() => {
    if (kind !== "loop" || hasUserInput || !defaultLoopLeverage || leverage === defaultLoopLeverage) return
    setLeverage(defaultLoopLeverage)
  }, [defaultLoopLeverage, hasUserInput, kind, leverage])

  // Deleverage's field unit: the debt token at its price, else USD (a token without a price cannot be converted).
  const debtPriceUsd = market?.debt.priceUsd && market.debt.priceUsd > 0 ? market.debt.priceUsd : null
  // A stablecoin debt repays in cents, any other token in about a cent's worth, as the debt card states it: the field read "17,070.836625" GHO.
  const repayDecimals =
    debtPriceUsd && market && !isStableSymbol(market.debt.symbol) ? tokenInputDecimals(debtPriceUsd) : 2
  const repayUsd = useMemo(() => {
    const parsed = parsePositiveActionAmount(repayInput)
    return parsed == null ? null : parsed * (debtPriceUsd ?? 1)
  }, [debtPriceUsd, repayInput])

  useEffect(() => {
    if (kind !== "deleverage" || !position || !initialLeverage) return
    const target = parsePositiveActionAmount(initialLeverage)
    if (target == null || target >= position.leverage) return
    const repayUnits = deleverageRepayUsdForTarget(position, target) / (debtPriceUsd ?? 1)
    setRepayInput(deleverageRepayInput(repayUnits, repayDecimals))
    setLeverage(String(target))
  }, [initialLeverage, kind, position?.id])

  useEffect(() => {
    if (stage !== "configure" && stage !== "review" && stage !== "error") return
    const parsed = parsePositiveActionAmount(leverage)
    if (parsed == null || kind !== "loop") return
    const next = String(snapLeverageToStep(parsed, leverageMin, loopLeverageMax, LOOP_ACTION_SLIDER_STEP))
    if (next !== leverage) setLeverage(next)
  }, [kind, leverage, leverageMin, loopLeverageMax, stage])

  const marketLabel = market ? formatLoopPairLabel(market.token0.symbol, market.token1.symbol) : ""
  const { walletId } = useAvanaIdentity()
  const feeBalances = useConvexProductWalletBalances(sandbox ? walletId : null)
  const feeHoldings = useMemo(
    () =>
      sandbox
        ? (feeBalances
            ?.filter((row) => row.sourceType === "wallet")
            .map((row) => {
              const price = priceFor(row.assetId)
              return price ? { ...row, valueUsd: row.amount * price } : row
            }) ?? null)
        : null,
    [feeBalances, priceFor, sandbox],
  )
  const mapQuote = useCallback(
    (quoted: LoopTransactionPreview, target: number) => {
      if (!market) return null
      const preview = withChargedFeeToken(quoted, feeHoldings)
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
        riskPremiumBps: market.debt.riskPremiumBps,
        t,
      })
    },
    [cashflow, feeHoldings, market, marketLabel, t],
  )

  // Display only: the mapped review of the quote. Cash flow arriving later re-maps it, never re-quotes it.
  const mappedPreviewUi = useMemo<LoopReviewUi | null>(() => {
    const shown = stage === "review" ? quote : shownQuote
    if (!shown || !market) return expiredUi
    const target = shown.intent.targetLeverage ?? 1
    if (
      kind === "loop" &&
      market.availableLiquidityUsd != null &&
      shown.amounts.borrowedUsd > market.availableLiquidityUsd &&
      market.debt.priceUsd
    ) {
      return buildLoopOverCapPreviewUi({
        collateralSymbol: market.pairLabel,
        borrowSymbol: market.debt.symbol,
        borrowAmount: shown.amounts.borrowedUsd / market.debt.priceUsd,
        borrowPriceUsd: market.debt.priceUsd,
        marketLabel,
        leverage: target,
        maxBorrowAmount: market.availableLiquidityUsd / market.debt.priceUsd,
        t,
      })
    }
    const mapped = mapQuote(shown, target)
    if (!mapped) return mapped
    if (kind !== "loop") return { ...mapped, leadRows: loopReviewLeadRows(shown, market) }
    const headed =
      shown.intent.actionType === "loop" && (adding || !sandbox)
        ? withLoopExistingPositionAmount(
            mapped,
            shown,
            adding ? (parseSandboxAdding(shown.intent.positionId)?.amountUsd ?? null) : null,
            t,
            market.debt,
          )
        : mapped
    // The rows travel with the review, so a review kept while its expired quote refreshes keeps them too.
    return { ...headed, leadRows: loopReviewLeadRows(shown, market) }
  }, [adding, expiredUi, kind, mapQuote, market, marketLabel, quote, sandbox, shownQuote, stage, t])
  // Every Loop review (Loop, Deleverage, Close) names its collateral as the configure card does: the LP pair, with both tokens' icons, never one token or the debt.
  // The review reads the gas of the calls this quote sends, live (network-cost.ts), once it opens.
  const estimateNetworkGas = session.estimateNetworkGas
  const liveGas = useMemo(() => {
    const reviewed = quote?.reviewed
    return estimateNetworkGas && quote && reviewed ? () => estimateNetworkGas(quote.intent, reviewed) : undefined
  }, [estimateNetworkGas, quote])
  const previewUi = useMemo<LoopReviewUi | null>(
    () =>
      mappedPreviewUi && market && !mappedPreviewUi.leadsWithDebt
        ? {
            ...mappedPreviewUi,
            assetLabel: market.pairLabel,
            assetSymbol: market.token0.symbol,
            borrowSymbol: market.token1.symbol,
          }
        : mappedPreviewUi,
    [mappedPreviewUi, market],
  )

  const largePriceDifference = Boolean(quote?.trade && quote.trade.priceDifferencePct > LOOP_LARGE_PRICE_DIFFERENCE_PCT)
  const reducing = kind === "loop" && requested?.actionType === "deleverage"
  const leverageChange = kind === "loop" && position != null && !openingNew && (!adding || addUsd == null)
  const firstLoop = leverageChange && !((position?.debtValueUsd ?? 0) > 0)
  const primaryVerb = reducing
    ? t("Reduce leverage")
    : leverageChange && !firstLoop
      ? t("Increase leverage")
      : descriptor.primaryVerb
  const receiptVerb = kind === "loop" ? (reducing ? "Deleverage" : "Leverage") : descriptor.primaryVerb

  useEffect(() => {
    // Do not re-quote while the reviewed call is being signed or sent: the review is what gets sent.
    if (stage !== "configure" && stage !== "review" && stage !== "error") return undefined
    const request = loopQuoteRequest({
      kind,
      market,
      position,
      leverage: deferredLeverage,
      hasUserInput,
      openingNew: opensQuoted,
      slippageBps,
    })
    if (!request) {
      setQuoted(null)
      return undefined
    }
    const key = loopQuoteKey(request)
    let cancelled = false
    const timer = setTimeout(() => {
      void session
        .previewTransaction(session.createIntent(request))
        .then((preview) => {
          if (cancelled) return
          setQuoted({ key, preview })
          setExpiredUi(null)
          setPriceAck(false)
        })
        // A failed re-quote keeps the last review on screen (its key no longer matches, so Review stays disabled): a session refresh must never blank the review block.
        .catch(() => undefined)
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
    opensQuoted,
    position,
    quoteNonce,
    slippageBps,
    session.createIntent,
    session.previewTransaction,
  ])

  useLayoutEffect(() => {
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
    closeAction()
  }, [closeAction, stage])

  const handlePrimary = useCallback(async () => {
    if (stage === "success") {
      router.push(successUi?.primaryCtaHref ?? dashboardHrefForProduct("loop"))
      return
    }
    if (stage === "configure") {
      if (!market || !previewUi?.allowed || !quote?.reviewed || !quoteCurrent) return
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
    // Send exactly what the review shows. A re-quote here would sign arguments the LP never reviewed, and a quote for other inputs than those on screen is never sent.
    const reviewed = quote?.reviewed
    if (!market || !quote || !reviewed || !previewUi?.allowed || !quoted || !quoteCurrent) return
    const executedKey = quoted.key
    if (largePriceDifference && !priceAck) return

    await submit(async () => {
      const reviewedUi = previewUi
      const result = await runActionSubmitFlow({
        simulated: isSandboxPage(),
        needsAllowance: false,
        timeoutMs: 0,
        onStage: setStage,
        execute: (follow) => {
          // Right before signing, the inputs must still be the ones this quote answers; if not, back to review.
          const changed: LoopTransactionResult = {
            id: quote.intent.id,
            hash: "",
            status: "failed",
            actionType: quote.intent.actionType,
            timestamp: Date.now(),
            expired: true,
          }
          const sent =
            requestedKeyRef.current === executedKey
              ? session.executeTransaction(quote.intent, reviewed, quote, follow)
              : Promise.resolve(changed)
          return sent.then((receipt) => ({
            ...receipt,
            receipt: { status: receipt.status, error: receipt.error ?? null, hash: receipt.hash },
          }))
        },
      })

      if (result.expired) {
        setQuoteExpired(true)
        setExpiredUi(reviewedUi)
        setQuoted(null)
        setStage("review")
        setQuoteNonce((nonce) => nonce + 1)
        return
      }
      if (result.status !== "success") {
        const reason = result.error ?? "The transaction failed."
        // A send still in flight or a cancel keeps its own words, so the notice knows it in every language.
        throw isPendingReason(reason) || isWalletCancel(reason) ? new Error(reason) : new Error(translateLoopMessage(t, reason))
      }

      // An unwind's receipt is the chain's: the debt it repaid, the debt left and what came back, never the review's estimate.
      const onChain = quote.intent.actionType === "loop" ? null : unwindReceiptFigures(result, market, quote)
      // The receipt states what was executed: the signed quote's leverage, never the field's.
      const target =
        onChain?.leverage ??
        (Number.isFinite(quote.after.leverage) && quote.after.leverage >= 1
          ? quote.after.leverage
          : (quote.intent.targetLeverage ?? 1))
      const debtDeltaUsd = quote.after.debtValueUsd - quote.before.debtValueUsd
      const debtMovedUsd = kind !== "close" && Number.isFinite(debtDeltaUsd) && debtDeltaUsd !== 0 ? Math.abs(debtDeltaUsd) : null
      const debtAdded = debtDeltaUsd > 0
      const repaidLabel = onChain?.repaid != null ? formatActionAmount(onChain.repaid, market.debt.symbol, 2) : null
      const executedMetrics = receiptMetrics(t, result)
      const success = mapBorrowSuccessToActionUi({
        // Short headline for every Loop receipt: "Loop successful", never "Increase leverage successful".
        title: kind === "close" ? t("Close successful") : t(`${receiptVerb} successful`),
        receiptHash: result.hash || null,
        receiptChainId: result.chainId,
        metrics: [
          ...executedMetrics,
          // The on-chain rows replace the reviewed health factor; a Sandbox loop has none and keeps the reviewed one.
          ...reviewedUi.metrics.filter((row) => executedMetrics.length === 0 || !RECEIPT_REPLACED_METRICS.has(row.id)),
        ],
        href: dashboardHrefForProduct("loop"),
        primaryCtaLabel: successDashboardCtaLabel("loop"),
        // A loop's headline is the debt it adds, the base of its platform fee, not the $10 top-up. Every leverage change shows the debt it moved, never the collateral value.
        preview:
          debtMovedUsd != null
            ? {
                ...reviewedUi,
                amountUsd: !debtAdded && onChain?.repaid != null && debtPriceUsd ? onChain.repaid * debtPriceUsd : debtMovedUsd,
                amountLabel:
                  !debtAdded && repaidLabel
                    ? repaidLabel
                    : debtPriceUsd
                      ? formatActionAmount(debtMovedUsd / debtPriceUsd, market.debt.symbol, 2)
                      : formatActionUsd(debtMovedUsd),
                rateLabel: t("Borrow APY"),
                // The base rate, the risk premium on its own green row under it, as the review and every Borrow receipt show them; never the two merged into one figure.
                rateValue: formatActionPercent(loopBaseBorrowApy(quote.rates.borrowApy, market.debt.riskPremiumBps) * 100),
              }
            : reviewedUi,
        verb: kind === "close" ? "Close" : debtMovedUsd == null ? receiptVerb : debtAdded ? t("Debt added") : t("Debt repaid"),
        feeAction: null,
      })
      setSuccessUi(
        success.receiptContext
          ? {
              ...success,
              // The review's own rows in its words ("Total collateral", "Debt"), with the executed health factor; the rate has its own row above them.
              receiptRows:
                kind === "close"
                  ? onChain
                    ? [{ id: "debt-repaid", label: t("Debt repaid"), value: repaidLabel ?? "" }]
                    : reviewReceiptRows({ metrics: success.metrics, marketValue: "" }, CLOSE_RECEIPT_SKIPS)
                  : [
                      { id: "leverage", label: "Leverage", value: formatMultiple(target) },
                      ...reviewReceiptRows(
                        {
                          metrics: [
                            ...success.metrics.filter((row) => !LEAD_ROW_RESTATED_METRICS.has(row.id)),
                            ...(reviewedUi.leadRows ?? [])
                              .filter((row) => row.id !== "review-leverage")
                              .map((row) => (onChain ? onChainLeadRow(row, onChain, market, quote) : row)),
                          ],
                          marketValue: reviewedUi.marketValue || market.pairLabel,
                        },
                        debtMovedUsd != null ? ["borrow-apy"] : [],
                      ),
                    ],
              receiptContext: {
                ...success.receiptContext,
                // What reached the wallet, from the transaction's transfers: the LP back on a close, and any token.
                ...(onChain
                  ? {
                      walletReceives:
                        [kind === "close" ? `${market.pairLabel} LP` : null, onChain.received].filter(Boolean).join(" + ") ||
                        undefined,
                    }
                  : {}),
                ...(debtMovedUsd != null && loopRiskPremiumLabel(quote.rates.borrowApy, market.debt.riskPremiumBps)
                  ? { ratePremium: loopRiskPremiumLabel(quote.rates.borrowApy, market.debt.riskPremiumBps)! }
                  : {}),
                iconPair: market.pairLabel,
              },
            }
          : success,
      )
      setStage("success")
    })
  }, [
    receiptVerb,
    debtPriceUsd,
    submit,
    kind,
    market,
    position,
    previewUi,
    quote,
    quoted,
    quoteCurrent,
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

  /** Deleverage: the debt still owed, in the repay field's unit. */
  const debtInRepayUnit = position ? position.debtValueUsd / (debtPriceUsd ?? 1) : 0
  const handleRepayChange = useCallback(
    (value: string) => {
      if (!position) return
      const parsed = parsePositiveActionAmount(value)
      setHasUserInput(true)
      setRepayInput(value)
      if (parsed != null && parsed > debtInRepayUnit + 1e-9) {
        setLeverage("")
        return
      }
      const amount = parsed
      const target = amount == null ? null : deleverageTargetForRepayUsd(position, amount * (debtPriceUsd ?? 1))
      // Twelve figures, so the target repays what was typed: cut to four decimals, 1,000 GHO typed repaid 999.95.
      setLeverage(target == null ? "" : String(Number(target.toPrecision(12))))
    },
    [debtInRepayUnit, debtPriceUsd, position, repayDecimals],
  )
  const handleRepayMax = useCallback(() => {
    if (!position || !(debtInRepayUnit > 0)) return
    // Max repays the whole debt: the loop unwinds to 1x and the NFT stays pledged.
    setHasUserInput(true)
    setRepayInput(deleverageRepayInput(debtInRepayUnit, repayDecimals))
    setLeverage("1")
  }, [debtInRepayUnit, position, repayDecimals])
  const handleDeleverageTarget = useCallback(
    (value: string) => {
      if (!position) return
      const target = parsePositiveActionAmount(value)
      if (target != null && target >= position.leverage - 1e-9) {
        setLeverage("")
        setRepayInput("")
        return
      }
      setHasUserInput(true)
      setLeverage(value)
      setRepayInput(
        target == null
          ? ""
          : deleverageRepayInput(deleverageRepayUsdForTarget(position, target) / (debtPriceUsd ?? 1), repayDecimals),
      )
    },
    [debtPriceUsd, position, repayDecimals],
  )

  const pickerItems = useMemo(() => {
    if (kind === "loop") {
      const owned = (entry: LoopMarket) => walletPositions.find((candidate) => candidate.marketSlug === entry.poolSlug)
      return [...session.markets]
        .sort((a, b) => Number(Boolean(owned(b))) - Number(Boolean(owned(a))))
        .map((entry) => {
          const mine = owned(entry)
          return {
            id: entry.id,
            name: formatLoopPairLabel(entry.token0.symbol, entry.token1.symbol),
            symbol: entry.token0.symbol,
            pairSymbols: [entry.token0.symbol, entry.token1.symbol] as [string, string],
            sublabel: mine
              ? `${entry.debt.symbol} · ${t("Position")} · ${formatActionUsd(mine.collateralValueUsd)}`
              : entry.debt.symbol,
            trailingLabel: `${fixedDigits(entry.netApyAtMax * 100, 2)}% ${t("Net APY")}`,
            ...(entry.availableLiquidityUsd != null
              ? { trailingSublabel: t("{amount} liquidity").replace("{amount}", formatActionUsd(entry.availableLiquidityUsd, { compact: true })) }
              : {}),
            marketFigures: true,
          }
        })
    }
    return walletPositions.flatMap((entry) => {
      const entryMarket = session.markets.find((candidate) => candidate.poolSlug === entry.marketSlug)
      if (!entryMarket) return []
      const short = shortPositionLabel(entry)
      return [
        {
          id: entry.id,
          name: short ? `${entryMarket.pairLabel} · ${short}` : `${entryMarket.pairLabel} LP`,
          symbol: entryMarket.token0.symbol,
          pairSymbols: [entryMarket.token0.symbol, entryMarket.token1.symbol] as [string, string],
          sublabel: `${formatMultiple(entry.leverage)} · ${formatActionUsd(entry.collateralValueUsd)}${
            entry.healthFactor != null ? ` · ${t("HF")} ${formatActionHealthFactor(entry.healthFactor)}` : ""
          }`,
          trailingLabel: formatActionUsd(entry.debtValueUsd),
          trailingSublabel: t("Debt"),
        },
      ]
    })
  }, [kind, session.markets, t, walletPositions])

  const handlePick = useCallback(
    (id: string) => {
      const picked =
        kind === "loop"
          ? marketsById.get(id)
          : session.markets.find(
              (entry) => entry.poolSlug === walletPositions.find((candidate) => candidate.id === id)?.marketSlug,
            )
      if (!picked) return
      setSelectedMarketId(kind === "loop" ? id : undefined)
      setSelectedPositionId(kind === "loop" ? undefined : id)
      setHasUserInput(false)
      setRepayInput("")
      setOpenAmount("")
      setLeverage(kind === "close" ? "1" : "")
      setStage("configure")
      const href = actionPagePath("loop", kind, {
        market: picked.id,
        ...(kind === "loop" ? {} : { position: id }),
        ...actionReturnParams(),
      })
      // The form holds the pick, so the page's address changes in place: a navigation to its own address could stay
      // pending after an in-app arrival and hold the step change back with it.
      if (embedded) router.replace(href)
      else replaceActionAddress(href)
    },
    [embedded, kind, marketsById, router, session.markets, walletPositions],
  )

  const openMarketOptions = useMemo(() => {
    if (!openingNew) return undefined
    const bySlug = new Map<string, typeof session.markets>()
    for (const entry of session.markets) bySlug.set(entry.poolSlug, [...(bySlug.get(entry.poolSlug) ?? []), entry])
    const options = [...bySlug.values()].flatMap((inPool) => {
      const pick = defaultLoopDebtMarket(inPool) ?? inPool[0]
      return pick
        ? [{ id: pick.id, label: `${pick.pairLabel} LP`, symbol: pick.token0.symbol, borrowSymbol: pick.token1.symbol }]
        : []
    })
    return options.length > 1 ? options : undefined
  }, [openingNew, session.markets])

  const marketMissing =
    !embedded && !initialPositionId && Boolean(initialMarketId) && session.marketsLoaded && !validInitialMarketId
  const shellTitle =
    marketMissing && stage === "select"
      ? t("Market not found")
      : kind === "loop"
        ? t("Leverage")
        : kind === "deleverage"
          ? t("Deleverage")
          : t("Close position")

  const step = useActionStep()
  const walletLpByMarket = useBorrowSessionContextOptional()?.state.accounts[walletId]?.walletLpBalancesUsd6
  const walletLps = useWalletLpPositions(walletId)
  const unpledgedBand = market?.bands.find(
    (band) =>
      (walletLpByMarket?.[band.slug] ?? 0n) > 0n ||
      Boolean(walletLps?.some((lp) => lp.market?.poolSlug === band.slug && lp.market.valueUsd6 > 0n)),
  )
  const pledgeReturnHref =
    embedded || !market ? closeHref : actionPagePath("loop", "loop", { market: market.id, return: closeHref })

  const deleverageRoom = getDeleverageLeverageMax(position?.leverage ?? Number.NaN, DELEVERAGE_STEP)
  const effectiveLeverageMax =
    kind === "deleverage"
      ? position && Number.isFinite(position.leverage)
        ? Math.max(deleverageRoom, Number(position.leverage.toFixed(2)))
        : deleverageRoom
      : loopLeverageMax
  const leverageStep = kind === "deleverage" ? DELEVERAGE_STEP : LOOP_ACTION_SLIDER_STEP
  const reading = !session.positionsLoaded && position == null
  const showRuler =
    kind === "loop"
      ? market != null
      : kind === "deleverage" && (reading || (position != null && deleverageRoom > leverageMin + 1e-9))
  const neutralShape = sidebar && kind === "loop" && session.positionsLoaded && !openAmount.trim()
  useEffect(() => {
    if (!neutralShape || !initialMarketId) return
    rememberLoopShellShape(initialMarketId, {
      adding,
      ruler: showRuler ? { min: leverageMin, max: effectiveLeverageMax, step: leverageStep } : null,
    })
  }, [adding, initialMarketId, effectiveLeverageMax, leverageMin, leverageStep, neutralShape, showRuler])
  // Every hook is above this line: the loading view below returns early, and a hook after it ran on some renders
  // only (React #310 on the Loop page).
  // The testnet's Get LP: a funded wallet with no LP in this pool gets one from the faucet, then pledges and loops it in
  // one batch, instead of a "No {pair} LP" dead end (every Loop row must open).
  const networkMode = useNetworkMode()
  const faucetBand = !sandbox && isTestNetwork(networkMode) && walletId
    ? market?.bands.map((band) => chainBorrowRefs(walletId)?.markets?.find((m) => m.poolSlug === band.slug)).find(Boolean)
    : undefined
  const [lpGrant, setLpGrant] = useState<{ pool: string; state: "pending" | "failed" } | null>(null)
  const lpGrantState = market && lpGrant?.pool === market.id ? lpGrant.state : null
  const getFaucetLp = useCallback(() => {
    if (!faucetBand || !market || !walletId) return
    setLpGrant({ pool: market.id, state: "pending" })
    grantMarketLp(walletId, faucetBand).then(
      () => {
        setLpGrant(null)
        requestBorrowPositionsRefresh()
      },
      () => setLpGrant({ pool: market.id, state: "failed" }),
    )
  }, [faucetBand, market, walletId])
  const awaitingMarket =
    !session.marketsLoaded && isConfigureVisibleStage(stage) && (!market || (Boolean(initialMarketId) && !validInitialMarketId))
  if (shouldShowActionSessionLoading(session.isHydrated) || awaitingMarket) {
    return (
      <ActionPageShell
        title={shellTitle}
        closeHref={closeHref}
        mode={embedded ? "embedded" : "page"}
        density={sidebar ? "sidebar" : "default"}
        hideTitle={embedded || sidebar}
        hideClose={embedded}
        flowHeaderStage={!embedded ? stage : undefined}
      >
        <LoopLoadingPanel kind={kind} page={!embedded} />
      </ActionPageShell>
    )
  }

  // One frame from form to receipt: the page title stays put at every stage, never swapped for a review heading.
  const hideTitle = embedded
  const isHomeLayout = embedded && layout === "home"
  const shellDensity = sidebar ? "sidebar" : isHomeLayout ? "home" : "default"
  const collateralValue = position ? formatActionUsd(position.collateralValueUsd, { exact: true }) : ""
  const leverageLabel = kind === "deleverage" ? t("Target leverage") : t("Your leverage")
  // A Loop market page has one debt: its token is fixed there. A large price difference asks for its acknowledgement there too; the max slippage sits in the settings gear at the top of the panel.
  const debtLocked = Boolean(validInitialMarketId)
  const showDebtSelector = Boolean(market && position && !debtLocked && debtMarkets.length > 1)
  const showPriceNotice = Boolean(largePriceDifference && quote?.trade)
  const debtFooter =
    market && position && (showDebtSelector || showPriceNotice) ? (
      <div className="space-y-3" data-testid="loop-controls">
        {showDebtSelector ? (
          <LoopDebtAssetSelector
            markets={debtMarkets}
            selectedId={market.id}
            existingReserveIds={position.debtReserveIds}
            onSelect={(id) => {
              setSelectedMarketId(id)
              setHasUserInput(kind !== "deleverage")
              if (kind === "deleverage") {
                setRepayInput("")
                setLeverage("")
              }
            }}
          />
        ) : null}
        {showPriceNotice && quote?.trade ? (
          <LoopPriceDifferenceNotice
            differencePct={quote.trade.priceDifferencePct}
            checked={priceAck}
            onCheckedChange={setPriceAck}
          />
        ) : null}
      </div>
    ) : null
  const shownDebtUsd =
    kind === "loop" && quote?.allowed ? quote.after.debtValueUsd : (position?.debtValueUsd ?? 0)
  // Deleverage's debt card is its input: the debt to repay, with Max for all of it.
  const repaying = kind === "deleverage" && position != null
  // The line under the repay field states what the chain's quote repays (the unwind swap decides it), never the typed
  // amount's own value; while that quote is read it is a grey bar.
  const typedRepayUnits = parsePositiveActionAmount(repayInput)
  const repayQuoted = repaying && typedRepayUnits != null && typedRepayUnits <= debtInRepayUnit + 1e-9
  const chainRepayUsd = repayQuoted && quoteCurrent && quote?.allowed ? quote.amounts.repaidUsd : null
  const repayUsdPending = repayQuoted && !quoteCurrent
  const repayUsdLabel =
    chainRepayUsd == null || !market
      ? undefined
      : Math.abs(chainRepayUsd - (repayUsd ?? 0)) < 0.01
        ? formatActionUsd(chainRepayUsd, { exact: true })
        : t("Repays {amount}").replace(
            "{amount}",
            debtPriceUsd != null
              ? formatActionAmount(chainRepayUsd / debtPriceUsd, market.debt.symbol)
              : formatActionUsd(chainRepayUsd, { exact: true }),
          )
  const loopNeutral = kind === "loop" && !opensQuoted && !hasUserInput
  const debtCard = market ? (
    <LoopDebtCard
      debtSymbol={market.debt.symbol}
      debtUsd={shownDebtUsd}
      debtPriceUsd={market.debt.priceUsd}
      leverage={
        kind === "loop" && quote?.allowed && quoteCurrent && Number.isFinite(quote.after.leverage)
          ? openingNew && position && position.collateralValueUsd > 0
            ? // A new loop states the slider's leverage, the one figure the slider and the summary read: the card's
              // own (amount + debt) ÷ amount, rounded down, read 2.54× under a 2.55× slider and 3.68× at a 3.70× max. Without a slider value, the figures' own, rounded down.
              (parsePositiveActionAmount(leverage) ??
              floorToCents(1 + quote.after.debtValueUsd / position.collateralValueUsd))
            : quote.after.leverage
          : realPosition && !openingNew
            ? realPosition.leverage
            : undefined
      }
      leverageBefore={kind === "loop" && realPosition && !openingNew ? realPosition.leverage : undefined}
      currentDebt={kind !== "loop" || !quote?.allowed}
      // A held loop shows the debt it carries, never "0"; a wallet with no loop shows the empty box.
      empty={loopNeutral && !((position?.debtValueUsd ?? 0) > 0)}
      footer={debtFooter}
      repay={
        kind === "deleverage"
          ? {
              amount: repaying ? repayInput : "",
              amountUsd: repaying ? (repayUsd ?? 0) : 0,
              onAmountChange: handleRepayChange,
              onMax: handleRepayMax,
              readOnly: !repaying,
              ...(repayUsdLabel ? { usdLabel: repayUsdLabel } : {}),
              usdPending: repayUsdPending,
            }
          : undefined
      }
    />
  ) : null
  const openUsdLabel = openingNew ? formatActionUsd(position?.collateralValueUsd ?? 0, { exact: true }) : undefined
  const addingUsdLabel = adding ? formatActionUsd(parsePositiveActionAmount(openAmount) ?? 0, { exact: true }) : undefined
  // Neutral, the ruler stands at the position's own leverage (never its 1x start): a 1.50x loop opened at 1x.
  // A typed repayment lands a little off its target once fees are taken: the ruler then reads the quote, as the button does.
  const repaidLeverage =
    kind === "deleverage" && repayInput && quoteCurrent && quote?.allowed && Number.isFinite(quote.after.leverage)
      ? String(quote.after.leverage)
      : null
  const rulerValue = loopNeutral
    ? defaultLoopLeverage || String(leverageMin)
    : repaidLeverage != null
    ? repaidLeverage
    : parsePositiveActionAmount(leverage) != null
      ? leverage
      : kind === "deleverage"
        ? String(effectiveLeverageMax)
        : kind === "loop" && defaultLoopLeverage
          ? defaultLoopLeverage
          : leverage
  const emptyReason =
    openingNew
      ? undefined
      : position != null
        ? // Loop on an existing position: the CTA asks for a leverage change until the ruler moves. Once it has, and on
          loopNeutral
          ? t("Adjust leverage")
          : requested && !previewUi && kind !== "deleverage" && !(adding && addUsd != null)
            ? kind === "close"
              ? t(descriptor.primaryVerb)
              : primaryVerb
            : undefined
        : reading
        ? // The words the form opens on, whatever the read brings: an amount to repay, a slider to move, a loop to close.
          kind === "loop"
          ? t("Adjust leverage")
          : kind === "close"
            ? t(descriptor.primaryVerb)
            : undefined
        : isExitKind
          ? t("No open position")
          : market
            ? t(STATUS_LINES.noLp)
            : t("No position")
  // The button's next step when there is nothing to act on (empty-states spec, section 4): the button is the only text. Over the wallet's budget the button says why, not "Invalid amount".
  const overBudget =
    takesAmount && session.positionsLoaded && Number.parseFloat(openAmount.replace(/,/g, "")) > openBudgetUsd + 0.005
  const pledgeBand = unpledgedBand ?? market?.bands[0]
  const faucetLpStep: ActionNextStep | null = faucetBand
    ? lpGrantState === "failed"
      ? { retry: getFaucetLp }
      : { action: { label: t("Get LP"), onSelect: getFaucetLp, pending: lpGrantState === "pending" } }
    : null
  // Under a dollar is dust a Max swap leaves behind (0.000057 AAVE), not something to loop.
  const sandboxSwapFunds =
    sandbox && market != null && loopSwapHref(market.token0.symbol, pledgeReturnHref) != null && overBudget
  const fundingStep: ActionNextStep | null =
    takesAmount && openingNew && session.positionsLoaded && openBudget != null && market && (openBudgetUsd < 1 || sandboxSwapFunds)
      ? sandbox
        ? loopSwapHref(market.token0.symbol, pledgeReturnHref)
          ? {
              action: {
                label: t("Swap for {symbol}").replace("{symbol}", market.token0.symbol),
                href: loopSwapHref(market.token0.symbol, pledgeReturnHref)!,
              },
            }
          : // The Sandbox swaps a few tokens only: for any other collateral the button just says it is missing.
            { reason: t(STATUS_LINES.noToken).replace("{symbol}", market.token0.symbol) }
        : !unpledgedBand && faucetLpStep
          ? faucetLpStep
          : pledgeBand
          ? {
              action: {
                label: t("Pledge LP"),
                href: actionPagePath("borrow", "supply", { market: pledgeBand.slug, return: pledgeReturnHref }),
              },
            }
          : null
      : null
  const repayOverDebt =
    kind === "deleverage" &&
    position != null &&
    (parsePositiveActionAmount(repayInput) ?? 0) > debtInRepayUnit + 1e-9
  const nextStep: ActionNextStep | null = fundingStep
    ? fundingStep
    : repayOverDebt
    ? { reason: t("Exceeds debt") }
    : overBudget
    ? { reason: t("Insufficient balance") }
    : openingNew || position != null || !session.positionsLoaded
      ? null
      : isExitKind
        ? {
            action: {
              label: t("Open a position"),
              ...step("loop", actionPagePath("loop", "loop", market ? { market: market.id } : undefined)),
            },
          }
        : market && unpledgedBand
          ? {
              action: {
                label: t("Pledge LP"),
                href: actionPagePath("borrow", "supply", { market: unpledgedBand.slug, return: pledgeReturnHref }),
              },
            }
          : faucetLpStep
            ? faucetLpStep
          : market
            ? // No LP for this loop: the button names what is missing, not "Get test funds" for a funded wallet.
              { reason: t("No {pair} LP").replace("{pair}", market.pairLabel) }
            : null

  return (
    <ActionPageShell
      mode={embedded ? "embedded" : "page"}
      density={shellDensity}
      title={shellTitle}
      hideTitle={hideTitle}
      hideClose={embedded}
      closeHref={closeHref}
      flowHeaderStage={!embedded ? stage : undefined}
    >
      {stage === "select" && !embedded ? (
        <ActionSelectStage
          items={pickerItems}
          searchPlaceholder={t("Search markets")}
          emptyTitle={kind === "loop" ? STATUS_LINES.noResults : STATUS_LINES.noOpenPosition}
          emptyDescription={
            kind === "loop" ? STATUS_LINES.noMatchingMarkets : STATUS_LINES.openOneFirst
          }
          loading={kind !== "loop" && !session.positionsLoaded}
          emptyAction={
            kind !== "loop" && session.positionsLoaded
              ? { label: t("Open a position"), href: actionPagePath("loop", "loop") }
              : undefined
          }
          onSelect={handlePick}
        />
      ) : null}

      {isSubmittingStage(stage) ? (
        <ActionProcessingStage verb={primaryVerb} preview={previewUi} closeHref={closeHref} stage={stage} />
      ) : null}

      {stage === "review" && previewUi ? (
        <ActionReviewStage
          title={reviewStageTitle(primaryVerb)}
          amountLabel={previewUi.amountTitle ?? "Collateral"}
          hideHeader
          preview={
            previewUi.leadRows
              ? { ...previewUi, metrics: previewUi.metrics.filter((row) => !LEAD_ROW_RESTATED_METRICS.has(row.id)) }
              : previewUi
          }
          leadRows={previewUi.leadRows}
          primaryLabel={primaryVerb}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          primaryPending={isPending}
          blockedReason={
            quoteCurrent
              ? null
              : quoteExpired || !quote
                ? t("Quote expired")
                : t("The quote changed. Review the updated amount before continuing.")
          }
          confirmationGate={
            largePriceDifference
              ? {
                  checked: priceAck,
                  onCheckedChange: setPriceAck,
                  label: t("I understand the large price impact."),
                }
              : undefined
          }
          networkCost={LOOP_NETWORK_COST[kind]}
          liveGas={liveGas}
        />
      ) : null}

      {stage === "success" && successUi ? (
        <ActionSuccessStage
          success={successUi}
          closeHref={closeHref}
          networkCost={LOOP_NETWORK_COST[kind]}
          onSecondary={
            sidebar
              ? () => {
                  setSuccessUi(null)
                  setHasUserInput(false)
                  setRepayInput("")
                  setOpenAmount("")
                  setLeverage(kind === "close" ? "1" : "")
                  setStage("configure")
                }
              : undefined
          }
        />
      ) : null}

      {isConfigureVisibleStage(stage) ? (
        <ActionConfigureStage
          // No position to deleverage or close sends nothing: no fee or gas line under its button.
          networkCost={isExitKind && position == null && !reading ? undefined : LOOP_NETWORK_COST[kind]}
          stage={stage === "error" ? "configure" : stage}
          verb={primaryVerb}
          inputLabel={adding ? t("Add collateral") : t("Collateral")}
          emptyReason={emptyReason}
          nextStep={nextStep}
          unavailableReason={frozenReason}
          unavailablePending={frozenPending}
          amount={takesAmount ? openAmount : repaying ? repayInput : ""}
          amountRequired={openingNew || repaying || (reading && kind === "deleverage") ? true : adding ? false : undefined}
          displayAmount={takesAmount ? undefined : collateralValue || "0"}
          amountUsdLabel={
            openingNew ? openUsdLabel : adding ? addingUsdLabel : position ? "" : formatActionUsd(0, { exact: true })
          }
          onAmountChange={(value) => {
            if (!takesAmount) return
            setHasUserInput(true)
            setOpenAmount(value)
          }}
          onMax={
            takesAmount && openBudgetUsd > 0
              ? () => {
                  setHasUserInput(true)
                  setOpenAmount(
                    maxFillAmount(sandboxLoopMaxUsd(openBudgetUsd, Number(leverage), adding ? realPosition : null), 2),
                  )
                }
              : undefined
          }
          preview={
            requested && previewUi && (quoteCurrent || previewUi.allowed)
              ? // The button appends the preview's amount to the verb; a leverage change reads two words alone.
                // Reduce leverage names the chain's resulting leverage, so none until its own quote lands.
                leverageChange || kind === "close" || (kind === "deleverage" && !quoteCurrent)
                ? { ...previewUi, amountLabel: "" }
                : previewUi
              : null
          }
          previewOutdated={!quoteCurrent}
          assetSymbol={market?.token0.symbol}
          borrowSymbol={market?.token1.symbol}
          assetLabel={market?.pairLabel}
          assetOptions={openingNew ? openMarketOptions : positionOptions}
          selectedAssetId={openingNew ? market?.id : (adding ? realPosition : position)?.id}
          onAssetSelect={(id) => {
            if (openingNew) {
              handlePick(id)
              return
            }
            setHasUserInput(kind === "close")
            setSelectedPositionId(id)
            setRepayInput("")
            setOpenAmount("")
            setLeverage(kind === "close" ? "1" : "")
            const held = walletPositions.find((candidate) => candidate.id === id)
            const inPool = held ? session.markets.filter((entry) => entry.poolSlug === held.marketSlug) : []
            const picked = held ? (inPool.find((entry) => held.debtReserveIds.includes(entry.debt.reserveId)) ?? defaultLoopDebtMarket(inPool)) : null
            if (picked) router.replace(actionPagePath("loop", kind, { market: picked.id, position: id, ...actionReturnParams() }))
          }}
          multiplierPending={reading}
          multiplier={showRuler ? rulerValue : undefined}
          onMultiplierChange={
            !showRuler
              ? undefined
              : kind === "deleverage"
                ? handleDeleverageTarget
                : (value) => {
                    setHasUserInput(true)
                    setLeverage(value)
                  }
          }
          multiplierMin={leverageMin}
          multiplierMax={effectiveLeverageMax}
          multiplierStep={leverageStep}
          multiplierLabel={leverageLabel}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          secondaryHref={closeHref}
          isPending={isPending}
          outcome={outcome}
          showBalance={takesAmount}
          balanceLabel={takesAmount ? t("Available") : undefined}
          balanceValue={takesAmount && openBudget != null ? formatActionUsd(openBudget) : undefined}
          amountReadOnly={!takesAmount}
          allowAssetSwitchWhenReadOnly
          hideAmountInput={!market}
          belowAmountSlot={debtCard}
          amountPlacement="inline"
          homeLayout={isHomeLayout}
          singlePrimaryCta={sidebar}
        />
      ) : null}

      {/* A full page has no Close tab: closing stays a secondary link under Deleverage, never its main action. */}
      {kind === "deleverage" && position != null && !onRequestClose && isConfigureVisibleStage(stage) ? (
        <button
          type="button"
          onClick={handleClose}
          disabled={isPending}
          className="mt-3 w-full px-4 py-2 text-center text-[14px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline disabled:cursor-not-allowed disabled:opacity-60"
          data-testid="loop-close-position"
        >
          {t("Close position")}
        </button>
      ) : null}
    </ActionPageShell>
  )
}

function loopSwapHref(symbol: string, returnHref: string) {
  const asset = SWAP_ASSETS.find(
    (item) => item.symbol.toUpperCase() === symbol.toUpperCase() && item.isSwapEnabled && !item.isLpToken,
  )
  return asset ? swapHref({ to: asset.id, return: returnHref }) : null
}

/** A leverage rounded down to the hundredth it shows: 3.683× reads 3.68×, never a 3.70× the figures do not reach. */
function floorToCents(value: number) {
  return Math.floor(value * 100 + 1e-9) / 100
}
