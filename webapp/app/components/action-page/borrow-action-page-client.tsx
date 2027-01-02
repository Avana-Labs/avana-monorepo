"use client"

import { replaceActionAddress } from "@/app/lib/action-system/action-links"
import { useCanonicalPriceFor } from "@/app/lib/prices/token-prices-context"
import { useKeptDraft } from "@/app/lib/action-system/use-kept-draft"
import { useActionStage } from "@/app/lib/action-system/use-action-stage"
import { feeActionForKind } from "@/app/lib/fees/front-end-fee"
import { useFrontendFeeRules } from "@/app/lib/fees/use-frontend-fee-rules"
import { blockedCtaLabel } from "@/app/lib/action-system/blocked-ui"
import { useFrozenMarket } from "@/app/lib/borrow-system/use-frozen-markets"
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, useLayoutEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { rememberAssetShellPool } from "@/app/borrow/_detail/sidebars/SidebarShell"
import { useWarmActionWallet } from "@/app/lib/web3/wallet-gate"
import { isAddress } from "viem"
import { parseFixed, currentDebtValueUsd6, usd6ToNumber, wadToPercent } from "@/app/lib/borrow-system/model"
import type { BorrowAction } from "@/app/lib/borrow-system/model"
import type { TransactionIntent as BorrowTransactionIntent, TransactionPreview } from "@/app/lib/borrow-system/contracts"
import {
  buildClaimBorrowAction,
  buildHomeClaimPreview,
  selectHomeBorrowTokensForMarket,
  selectHomeDebtMap,
  selectHomeRepayTokensForMarket,
} from "@/app/lib/borrow-system/action-preview-runtime"
import { buildRepayPreviewModel, buildWithdrawPreviewModel } from "@/app/lib/borrow-system/preview-builders"
import { buildCollateralPicker, walletLpUsdByMarket } from "@/app/lib/borrow-system/collateral-picker"
import { useWalletBorrowAccounts } from "@/app/lib/borrow-system/use-wallet-borrow-accounts"
import { borrowMarketDetailPath } from "@/app/lib/borrow-routes"
import { useAvanaIdentity, useBorrowSessionContext } from "@/app/lib/avana-session/avana-sessions-provider"
import { useTransactAccess } from "@/app/lib/transact-access"
import type { ActionKind, ActionPreviewUi, ActionStage } from "@/app/lib/action-system/contracts"
import { actionOfHref, getActionDescriptor, actionPagePath } from "@/app/lib/action-system/contracts"
import {
  mapBorrowSuccessToActionUi,
  mapBorrowRemovePreviewToActionUi,
  mapBorrowRepayPreviewToActionUi,
  mapBorrowSupplyPreviewToActionUi,
  mapBorrowTransactionPreviewToActionUi,
  repayMaxTokens,
  reviewReceiptRows,
  type LpFeeHoldings,
} from "@/app/lib/action-system/adapters/borrow-preview-mapper"
import { mapBorrowRewardsClaimPreviewToActionUi } from "@/app/lib/action-system/adapters/claim-fees-preview-mapper"
import { ActionBorrowContextBar } from "@/app/components/action-page/action-borrow-context-bar"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { actionReturnParams, useActionClose } from "@/app/components/action-page/action-close"
import { ActionConfigureStage, ActionConfigureAmountSection } from "@/app/components/action-page/action-configure-stage"
import { ActionLeverageRuler } from "@/app/components/action-page/action-leverage-ruler"
import { ActionSelectStage } from "@/app/components/action-page/action-select-stage"
import { ActionSuccessStage } from "@/app/components/action-page/action-success-stage"
import { ActionProcessingStage } from "@/app/components/action-page/action-processing-stage"
import { ActionReviewStage } from "@/app/components/action-page/action-review-stage"
import {
  shouldShowActionSessionLoading,
} from "@/app/components/action-page/action-session-loading"
import { formatActionAmount, formatActionUsd } from "@/app/lib/action-system/formatters"
import { runActionSubmitFlow } from "@/app/lib/action-system/action-submit-runtime"
import { sameWalletSteps } from "@/app/lib/routers/wallet-steps"
import { isSandboxPage, useNetworkMode } from "@/app/lib/network-mode/client"
import { isTestNetwork, usePoolVenueHref, venuePoolsPageHref } from "@/app/lib/borrow-system/lp-source"
import { useConvexProductWalletBalances } from "@/app/lib/swap-system/use-convex-wallet-balances"
import { walletHoldingOf } from "./repay-wallet-balance"
import { dexLinksFor } from "@/app/lib/detail-page/dex-links"
import { useActionNetworkGuard } from "@/app/lib/web3/use-action-network-guard"
import { humanizeBlockedReason } from "@/app/lib/action-system/blocked-reason"
import { dashboardHrefForProduct, successDashboardCtaLabel } from "@/app/lib/action-system/dashboard-routing"
import { formatBorrowLpSymbolLabel, formatBorrowMarketLabel } from "@/app/lib/borrow-system/market-labels"
import { availableToBorrowUsd, positionYield } from "@/app/lib/borrow-system/dashboard-selectors"
import {
  assetAvailableUsd,
  borrowAssetForPool,
  borrowSelectItemsForMarket,
  claimSelectItemsForWallet,
  repaySelectItemsForWallet,
  removeSelectItemsForWallet,
  debtMatchesAsset,
  resolveBorrowAssetId,
  resolveBorrowMarketForAsset,
  resolveBorrowTokenSelection,
  resolveClaimMarketId,
  supplySelectItemsForWallet,
} from "@/app/lib/action-system/resolve-borrow-context"
import {
  isConfigureVisibleStage,
  isProcessingStage,
  isSubmittingStage,
  reviewStageTitle,
} from "@/app/lib/action-system/stage-machine"
import { parseActionPercentBps, parsePositiveActionAmount, maxFillAmount, tokenInputDecimals } from "@/app/lib/action-system/amount-input"
import {
  pledgeAmountUsd6,
  pledgeFillAmount,
  debtUnitPriceUsd6,
  repayMaxFillAmount,
  repayUsdForTokenAmount,
  resolveClaimPositions,
  samePairSupplyItem,
  selectionsFromPositions,
} from "./borrow-action-selection"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useActionStep } from "@/app/components/action-page/action-page-tabs"
import { useActionSubmit } from "@/app/components/action-page/use-action-submit"
import { grantMarketLp, testFundsStep } from "@/app/lib/action-system/test-funds-step"
import { chainBorrowRefs } from "@/app/lib/borrow-system/chain-refs"
import { STATUS_LINES } from "@/app/lib/action-system/status-lines"
import type { ActionNextStep } from "@/app/components/action-page/action-configure-stage"
import { useNetworkCost, type NetworkCostAction } from "@/app/lib/action-system/network-cost"

const BORROW_NETWORK_COST: Readonly<Record<"borrow" | "repay" | "supply" | "remove" | "claim", NetworkCostAction>> = {
  borrow: "borrow",
  repay: "borrow-repay",
  supply: "borrow-pledge",
  remove: "borrow-remove",
  claim: "borrow-claim",
}

function supplyPreviewUi(
  preview: TransactionPreview,
  {
    session,
    walletId,
    marketId,
    amountUsd,
    marketLabel,
    creditScopeLabel,
    lpFeeHoldings,
  }: {
    session: ReturnType<typeof useBorrowSessionContext>
    walletId: string
    marketId: string
    amountUsd: number
    marketLabel: string
    creditScopeLabel?: string | null
    lpFeeHoldings?: LpFeeHoldings
  },
): ActionPreviewUi {
  const market = session.state.markets[marketId]
  const assets = session.getBorrowableAssetsForMarket(marketId)
  const pledgeUsd6 = preview.after.collateralValueUsd6 - preview.before.collateralValueUsd6
  return mapBorrowSupplyPreviewToActionUi(preview, {
    position: positionYield(session.state, walletId, marketId),
    symbol: formatBorrowLpSymbolLabel(market),
    amountUsd,
    marketLabel,
    poolLabel: market?.display.name ?? marketLabel,
    collateralSymbol: market?.display.visuals[0]?.symbol ?? "LP",
    borrowSymbol: market?.display.visuals[1]?.symbol ?? "",
    collateralFactorPct: market ? wadToPercent(market.riskConfig.collateralFactorWad) : 0,
    ...(market ? { liquidationThresholdPct: wadToPercent(market.riskConfig.liquidationThresholdWad) } : {}),
    riskPremiumPct: market?.listPremiumBps != null ? market.listPremiumBps / 100 : null,
    // What the Borrow form offers next, before and after: the borrowing power itself is more than its Max lends.
    availableUsd: [
      availableToBorrowUsd(session.state, walletId, marketId),
      availableToBorrowUsd(session.state, walletId, marketId, pledgeUsd6 > 0n ? pledgeUsd6 : 0n),
    ],
    borrowableAssetsLabel: assets.map((asset) => asset.symbol).join(", ") || "—",
    borrowableAssetSymbols: assets.map((asset) => asset.symbol),
    creditScopeLabel: creditScopeLabel ?? undefined,
    walletBalanceUsd: usd6ToNumber(session.state.accounts[walletId]?.walletLpBalancesUsd6[marketId] ?? 0n),
    lpFeeHoldings,
  })
}

function maxBorrowAfterPledge(preview: TransactionPreview, pledging: boolean): number {
  if (!pledging) return usd6ToNumber(preview.before.availableBorrowCapacityUsd6)
  const room = preview.after.borrowCapacityUsd6 - preview.before.totalBorrowedUsd6
  return usd6ToNumber(room > 0n ? room : 0n)
}

function lpFeeHoldingsFor(
  session: ReturnType<typeof useBorrowSessionContext>,
  marketId: string,
  rows: NonNullable<LpFeeHoldings>["rows"] | null,
): LpFeeHoldings {
  if (!rows) return null
  const priced = rows.map((row) => {
    const priceUsd = usd6ToNumber(session.state.assets[row.assetId ?? ""]?.snapshot.priceUsd6 ?? 0n)
    return priceUsd > 0 ? { ...row, valueUsd: row.amount * priceUsd } : row
  })
  return { rows: priced, poolSymbols: (session.state.markets[marketId]?.display.visuals ?? []).map((visual) => visual.symbol) }
}

function pledgeOptions(
  session: ReturnType<typeof useBorrowSessionContext>,
  marketId: string,
  pledgeUsd6: bigint | undefined,
  lpFeeHoldings?: LpFeeHoldings,
) {
  if (!pledgeUsd6) return {}
  return {
    pledging: true,
    pledge: { pairLabel: session.state.markets[marketId]?.display.name ?? "LP", valueUsd: usd6ToNumber(pledgeUsd6) },
    lpFeeHoldings,
  }
}

export function BorrowActionPageClient({
  kind,
  closeHref = "/borrow",
  embedded = false,
  sidebar = false,
  layout = "default",
  pledgeInPlace = false,
  initialAssetId,
  initialMarketId,
  initialAmount = "",
  initialPositionId,
  initialDebtId,
  lpPairSymbols,
  assetSymbolHint,
  keptMarketId,
  onMarketChange,
}: {
  kind: Extract<ActionKind, "borrow" | "repay" | "supply" | "remove" | "claim">
  closeHref?: string
  embedded?: boolean
  sidebar?: boolean
  layout?: "default" | "home"
  pledgeInPlace?: boolean
  initialAssetId?: string
  initialMarketId?: string
  initialAmount?: string
  initialPositionId?: string
  initialDebtId?: string
  lpPairSymbols?: readonly [string, string]
  assetSymbolHint?: string
  /** The home card's pool from its last tab: this tab opens on it while the wallet holds something there for this action. */
  keptMarketId?: string
  /** The pool the form is on, each time it changes: the action's address keeps it for a reload. */
  onMarketChange?: (marketId: string) => void
}) {
  const descriptor = getActionDescriptor("borrow", kind)
  useFrontendFeeRules()
  const router = useRouter()
  const closeAction = useActionClose(closeHref, embedded)
  const { walletId } = useAvanaIdentity()
  useWarmActionWallet(!embedded)
  const session = useBorrowSessionContext()
  const { t } = useTranslation()
  const isHomeZeroState =
    embedded && layout === "home" && !initialMarketId && !initialAssetId && !initialDebtId && !initialPositionId
  const isHomeBorrowZeroState = isHomeZeroState && kind === "borrow"
  const usesAllMarketPools = kind === "borrow" || kind === "supply"
  const scopeCollateralToAsset = Boolean(sidebar && initialAssetId && (kind === "borrow" || kind === "repay"))
  // A guest holds no collateral: an asset page's card stays on "Select pool" as its first frame shows it, never a pool
  // picked for them a few seconds later.
  const access = useTransactAccess()
  const guestAssetCard = scopeCollateralToAsset && access === "guest"
  const lockedToPage = Boolean(sidebar && initialMarketId && !initialAssetId)
  // Borrow, Repay, Remove and Collect fees pick one of the wallet's accounts, read as Portfolio reads them (largest first, with value and health factor), then the LP it holds unpledged; never a market it holds nothing in.
  const borrowAccounts = useWalletBorrowAccounts()
  const walletLpBalancesUsd6 = session.state.accounts[walletId]?.walletLpBalancesUsd6
  const claimableByMarket = useMemo(() => {
    const byMarket: Record<string, number> = {}
    if (kind !== "claim") return byMarket
    for (const item of claimSelectItemsForWallet(session, walletId)) {
      const market = resolveClaimMarketId(item.marketId)
      byMarket[market] = (byMarket[market] ?? 0) + item.claimableUsd
    }
    return byMarket
  }, [kind, session, walletId])
  const picker = useMemo(
    () =>
      kind === "supply"
        ? null
        : buildCollateralPicker({
            kind,
            supplies: borrowAccounts.supplies,
            debts: borrowAccounts.debts,
            walletLpUsd: walletLpUsdByMarket(walletLpBalancesUsd6),
            feesUsd: claimableByMarket,
            catalog: session.availableCollateralPools,
            marketIds:
              scopeCollateralToAsset && initialAssetId ? (session.state.assets[initialAssetId]?.marketIds ?? []) : undefined,
            dynamicFeeIds: new Set(
              Object.values(session.state.markets)
                .filter((market) => /\bDynamic\b/.test(market.spokeName ?? ""))
                .map((market) => market.id),
            ),
          }),
    [
      borrowAccounts.debts,
      borrowAccounts.supplies,
      claimableByMarket,
      initialAssetId,
      kind,
      scopeCollateralToAsset,
      session.availableCollateralPools,
      session.state.assets,
      session.state.markets,
      walletLpBalancesUsd6,
    ],
  )
  const collateralPoolOptions = useMemo(
    () => (picker ? picker.rows.map((row) => row.pool) : session.availableCollateralPools),
    [picker, session.availableCollateralPools],
  )
  const walletReading =
    shouldShowActionSessionLoading(session.isHydrated) ||
    (isAddress(walletId) && (!session.positionsLoaded || session.lpBalancesLoaded === false))
  const catalogRead = Object.keys(session.state.markets).length > 0
  const linksAnyMarket = usesAllMarketPools || kind === "remove" || kind === "claim"
  const hasInvalidInitialMarket = Boolean(
    initialMarketId &&
    !initialAssetId &&
    (linksAnyMarket ? catalogRead : !walletReading) &&
    // A market is "available" whenever it exists in the catalog — the wallet may simply not hold a position in it yet (never a dead-end).
    (linksAnyMarket
      ? !session.state.markets[initialMarketId]
      : !session.collateralPools.some((pool) => pool.id === initialMarketId)),
  )
  const resolvedInitialMarket = useMemo(() => {
    if (guestAssetCard) return undefined
    if (initialAssetId) {
      return resolveBorrowMarketForAsset(session, initialAssetId, hasInvalidInitialMarket ? undefined : initialMarketId)
    }
    if (initialMarketId && !hasInvalidInitialMarket) return initialMarketId
    return undefined
  }, [guestAssetCard, hasInvalidInitialMarket, initialAssetId, initialMarketId, session])
  const resolvedInitialAsset = useMemo(
    () => (initialAssetId ? resolveBorrowAssetId(session.state, initialAssetId, resolvedInitialMarket) : ""),
    [initialAssetId, resolvedInitialMarket, session.state],
  )
  const [stage, setStage] = useActionStage<ActionStage>(() => {
    if (embedded) return "configure"
    if (kind === "repay") return "configure"
    if (hasInvalidInitialMarket && kind !== "remove" && kind !== "claim") return "select"
    if (kind === "borrow" && !initialAssetId) return "select"
    if (kind === "supply" && !initialMarketId) return "select"
    if (kind === "claim" && !initialMarketId && !initialPositionId) return "select"
    if (kind === "remove" && !initialMarketId && !initialPositionId) return "select"
    return "configure"
  })
  const { successUi, setSuccessUi, outcome, setOutcome, isPending, submit, blockWrongNetwork } = useActionSubmit({
    setStage,
    fallbackMessage: "Transaction failed",
  })
  const [assetId, setAssetId] = useKeptDraft(`borrow:${kind}:${initialMarketId ?? initialPositionId ?? ""}:asset`, resolvedInitialAsset)
  const [unavailableAsset, setUnavailableAsset] = useState<string | null>(null)
  const chooseAsset = useCallback((id: string) => {
    setUnavailableAsset(null)
    setAssetId(id)
  }, [])
  const [pledgeLp, setPledgeLp] = useState<{ marketId: string; usd6: bigint } | null>(null)
  const [marketId, setMarketId] = useState(
    isHomeZeroState
      ? (keptMarketId ?? "")
      : (resolvedInitialMarket ??
          (hasInvalidInitialMarket || kind !== "supply" ? "" : (session.collateralPools[0]?.id ?? ""))),
  )
  useEffect(() => {
    if (marketId) onMarketChange?.(marketId)
  }, [marketId, onMarketChange])
  const adoptedLinkedMarketRef = useRef(false)
  useLayoutEffect(() => {
    if (adoptedLinkedMarketRef.current || embedded || !initialMarketId || initialAssetId || hasInvalidInitialMarket) return
    adoptedLinkedMarketRef.current = true
    // The linked market wins over the largest-account default that may have filled first (Remove for WBTC/WETH opened WBTC/USDC). This runs once, before the user can pick, so it never overrides a choice.
    setStage((current) => (current === "select" && kind !== "borrow" && kind !== "repay" ? "configure" : current))
    if (marketId === initialMarketId) return
    setMarketId(initialMarketId)
  }, [embedded, hasInvalidInitialMarket, initialAssetId, initialMarketId, kind, marketId])
  // The linked market or asset is not listed (a stale link): the picker, once what it is checked against is read.
  const invalidLinkSettledRef = useRef(false)
  useLayoutEffect(() => {
    if (embedded || kind === "repay" || invalidLinkSettledRef.current || walletReading || !catalogRead) return
    invalidLinkSettledRef.current = true
    const unknownAsset = kind === "borrow" && Boolean(initialAssetId) && !resolvedInitialAsset
    if (!hasInvalidInitialMarket && !unknownAsset) return
    if (kind === "remove" || kind === "claim") return
    setStage((current) => (current === "configure" ? "select" : current))
  }, [catalogRead, embedded, hasInvalidInitialMarket, initialAssetId, kind, resolvedInitialAsset, walletReading])
  const [amount, setAmount] = useKeptDraft(`borrow:${kind}:${initialMarketId ?? initialPositionId ?? ""}:amount`, initialAmount)
  const deferredAmount = useDeferredValue(amount)
  const [percent, setPercent] = useKeptDraft(`borrow:${kind}:${initialMarketId ?? initialPositionId ?? ""}:percent`, () => (kind === "remove" ? initialAmount : "25"))
  const deferredPercent = useDeferredValue(percent)
  const [previewResult, setPreviewResult] = useState<{ key: string; value: ActionPreviewUi | null } | null>(null)
  const [reviewPreviewUi, setReviewPreviewUi] = useState<ActionPreviewUi | null>(null)
  const [claimPositionId, setClaimPositionId] = useState(initialPositionId ?? "")
  const [removePositionId, setRemovePositionId] = useState(initialPositionId ?? "")
  const removePosition = useMemo(() => {
    if (kind !== "remove") return undefined
    const positions = session.state.accounts[walletId]?.collateralPositions ?? []
    if (removePositionId) return positions.find((position) => position.id === removePositionId)
    const matching = positions.filter((position) => position.marketId === marketId)
    return matching.length === 1 ? matching[0] : undefined
  }, [kind, marketId, removePositionId, session.state.accounts, walletId])
  const networkGuard = useActionNetworkGuard()
  const networkGuardRef = useRef(networkGuard)
  networkGuardRef.current = networkGuard
  const lastInitialAssetIdRef = useRef(initialAssetId)
  const lastInitialMarketIdRef = useRef(initialMarketId)

  // Accrued to now so Outstanding debt and Max include the interest since the last write (the dashboard figure); the stored index made a "full" repay leave that interest behind.
  const debtPositions = useMemo(() => session.state.accounts[walletId]?.debtPositions ?? [], [session.state, walletId])
  const [debtPositionId, setDebtPositionId] = useState(initialDebtId ?? "")

  const debtPosition = useMemo(() => {
    if (debtPositionId) {
      return debtPositions.find((position) => position.id === debtPositionId) ?? null
    }
    if (kind !== "repay") return null
    if (initialAssetId) {
      const assetIds = new Set([initialAssetId, resolvedInitialAsset].filter(Boolean))
      const exact = debtPositions.filter((position) => assetIds.has(position.assetId))
      // The same asset on another Spoke (Ask AI names `gho`, not the Spoke's scoped id).
      const ofAsset = exact.length
        ? exact
        : debtPositions.filter((position) => debtMatchesAsset(session.state, position.assetId, initialAssetId))
      const inMarket = initialMarketId ? ofAsset.find((position) => position.marketId === initialMarketId) : undefined
      if (inMarket ?? ofAsset[0]) return inMarket ?? ofAsset[0]!
      // An asset's own page repays only that asset: another token's debt is never shown as its outstanding debt.
      if (sidebar) return null
    }
    if (initialMarketId) {
      return (
        debtPositions.find((position) => position.marketId === initialMarketId) ??
        debtPositions.find((position) => {
          const spokeId = session.state.markets[initialMarketId]?.spokeId
          if (!spokeId || !position.marketId) return false
          return session.state.markets[position.marketId]?.spokeId === spokeId
        }) ??
        (lockedToPage ? null : (debtPositions[0] ?? null))
      )
    }
    // The home card repays the debt of the pool it is on (as its pool picker finds it), or none until one is picked.
    if (isHomeZeroState) {
      const spokeId = session.state.markets[marketId]?.spokeId
      return (
        debtPositions.find((position) => position.marketId === marketId) ??
        (spokeId ? debtPositions.find((position) => position.spokeId === spokeId) : undefined) ??
        null
      )
    }
    // Otherwise resolve to a real debt — the one in the currently selected market, else the sole/first debt.
    return debtPositions.find((position) => position.marketId === marketId) ?? debtPositions[0] ?? null
  }, [
    debtPositionId,
    debtPositions,
    initialAssetId,
    initialMarketId,
    isHomeZeroState,
    kind,
    lockedToPage,
    marketId,
    resolvedInitialAsset,
    session.state.markets,
    sidebar,
  ])

  // A linked or kept market stands only while the wallet holds something there the action can use (or the page is that pool's own); otherwise the wallet's largest account does, never a market it holds nothing in.
  const keepsMarket = (id: string) =>
    !picker ||
    lockedToPage ||
    !borrowAccounts.loaded ||
    picker.holds(id) ||
    ((kind === "remove" || kind === "claim") && Boolean(initialMarketId) && id === initialMarketId && !hasInvalidInitialMarket) ||
    ((kind === "remove" || kind === "claim") &&
      (borrowAccounts.supplies.some((supply) => supply.pool.id === id) || session.collateralPools.some((pool) => pool.id === id)))
  const fallbackMarketId = picker ? (picker.defaultId ?? "") : (session.collateralPools[0]?.id ?? "")
  const activeMarketId =
    hasInvalidInitialMarket && !picker
      ? ""
      : (marketId && keepsMarket(marketId) ? marketId : "") || (isHomeZeroState ? "" : fallbackMarketId)
  const selectMarketId = activeMarketId
  const { reason: frozenReason, pending: frozenPending } = useFrozenMarket("borrow", kind, activeMarketId || marketId)
  const pledgeFor = useCallback(
    (market: string): { pledgeLpUsd6?: bigint } =>
      kind === "borrow" && pledgeLp && pledgeLp.marketId === market ? { pledgeLpUsd6: pledgeLp.usd6 } : {},
    [kind, pledgeLp],
  )
  // A borrow that pledges in the same batch costs both calls' gas; its receipt says so by the LP it sent.
  const networkCost: NetworkCostAction =
    kind === "borrow" && (pledgeFor(activeMarketId).pledgeLpUsd6 || successUi?.receiptContext?.walletSends)
      ? "borrow-with-pledge"
      : BORROW_NETWORK_COST[kind]
  const claimCostUsd = useNetworkCost(kind === "claim" ? networkCost : undefined)?.usd ?? null
  const resolvedBorrowAssetId = useMemo(
    () => (kind === "borrow" && assetId ? resolveBorrowAssetId(session.state, assetId, activeMarketId) : ""),
    [activeMarketId, assetId, kind, session.state],
  )
  const [lpRefresh, setLpRefresh] = useState(0)
  const lpSyncing = lpRefresh % 2 === 1
  const walletLpKey = `${String(walletLpBalancesUsd6?.[activeMarketId] ?? 0n)}:${lpRefresh}`
  const previewKey = JSON.stringify([
    amount,
    percent,
    kind,
    walletId,
    activeMarketId,
    resolvedBorrowAssetId,
    debtPosition?.id,
    claimPositionId,
    removePositionId,
    walletLpKey,
  ])
  const rawPreviewUi = previewResult?.key === previewKey ? previewResult.value : null

  const debts = useMemo(() => selectHomeDebtMap(session.state, walletId), [session.state, walletId])
  // Removing collateral that still backs a debt is refused on chain: the button says why ("Repay debt first"), never a bare "Not available".
  const previewUi = useMemo(() => {
    if (kind !== "remove" || !rawPreviewUi || !rawPreviewUi.blockedReason) return rawPreviewUi
    if (!((debts[marketId] ?? 0) > 0)) return rawPreviewUi
    const label = rawPreviewUi.blockedCta ?? blockedCtaLabel(rawPreviewUi.blockedReason).label
    if (label !== "Not available" && label !== "Reduce amount" && label !== t("Not available")) return rawPreviewUi
    return { ...rawPreviewUi, blockedReason: "Repay debt first", blockedCta: t("Repay debt first") }
  }, [debts, kind, marketId, rawPreviewUi, t])
  const activePool = useMemo(() => {
    const matched = collateralPoolOptions.find((pool) => pool.id === activeMarketId)
    if (matched) return matched
    // In the home zero-state we intentionally render no pre-selected pool (no collateral value, no health factor) until the user picks one — so don't fall back to the first pledged pool here.
    if (isHomeZeroState) return null
    // No picker and nothing pledged (no wallet yet): a pool page's own pool below, never the bare "LP" card.
    if (!picker && collateralPoolOptions[0]) return collateralPoolOptions[0]
    const account = borrowAccounts.supplies.find((supply) => supply.pool.id === activeMarketId)
    if (account) return account.pool
    const listed = activeMarketId ? session.availableCollateralPools.find((pool) => pool.id === activeMarketId) : undefined
    return listed ? { ...listed, collateralUsd: 0, ownCollateralUsd: 0, borrowPowerUsd: 0, liquidationUsd: 0 } : null
  }, [activeMarketId, borrowAccounts.supplies, collateralPoolOptions, isHomeZeroState, picker, session.availableCollateralPools])
  const borrowTokens = useMemo(
    () =>
      activeMarketId
        ? selectHomeBorrowTokensForMarket(session.state, walletId, activeMarketId)
        : isHomeBorrowZeroState
          ? // Zero-state (no collateral picked yet): expose the full borrowable set so the
            selectHomeBorrowTokensForMarket(session.state, walletId, "")
          : [],
    [activeMarketId, isHomeBorrowZeroState, session.state, walletId],
  )
  const repayTokens = useMemo(
    () => (activeMarketId ? selectHomeRepayTokensForMarket(session.state, walletId, activeMarketId) : []),
    [activeMarketId, session.state, walletId],
  )
  const usesCollateralContext =
    kind === "borrow" || kind === "repay" || kind === "remove" || kind === "claim" || (kind === "supply" && !embedded)
  const showCollateralContextBar =
    usesCollateralContext &&
    (isConfigureVisibleStage(stage) || stage === "review") &&
    (activePool != null || isHomeZeroState || picker != null)

  const detailPath = usePathname() ?? ""
  const openedPoolKept = useRef(false)
  const openedPool =
    sidebar && kind === "borrow" && isAddress(walletId) && catalogRead && !walletReading ? activePool : undefined
  useEffect(() => {
    if (openedPool === undefined || openedPoolKept.current) return
    openedPoolKept.current = true
    const [first, second] = openedPool?.visuals.map((visual) => visual.symbol) ?? []
    rememberAssetShellPool(
      detailPath,
      openedPool && first && second ? { wallet: walletId, name: openedPool.name, symbols: [first, second] } : null,
    )
  }, [detailPath, openedPool, walletId])

  // The full page's address follows the collateral and asset the form now holds, so it never names another asset.
  const replaceBorrowUrl = useCallback(
    (market: string, asset: string) => {
      if (embedded || typeof window === "undefined") return
      const url = actionPagePath("borrow", "borrow", { market, ...(asset ? { asset } : {}), ...actionReturnParams() })
      replaceActionAddress(url)
    },
    [embedded],
  )

  const handlePoolChange = useCallback(
    (poolId: string) => {
      if (scopeCollateralToAsset && poolId && poolId !== activeMarketId) {
        router.push(borrowMarketDetailPath(poolId))
        return
      }

      setMarketId(poolId)
      setPledgeLp(null)
      setAmount("")
      setPercent(kind === "remove" ? initialAmount : "25")
      if (kind === "borrow") {
        const firstToken = selectHomeBorrowTokensForMarket(session.state, walletId, poolId)[0]?.id
        const next = borrowAssetForPool(session.state, assetId, poolId, firstToken)
        setUnavailableAsset(next.unavailableSymbol)
        setAssetId(next.assetId)
        if (assetId.trim()) replaceBorrowUrl(poolId, next.assetId)
        return
      }
      if (kind === "repay") {
        const position =
          debtPositions.find((entry) => entry.marketId === poolId) ??
          debtPositions.find((entry) => {
            const spokeId = session.state.markets[poolId]?.spokeId
            return spokeId ? entry.spokeId === spokeId : false
          }) ??
          null
        if (position) setDebtPositionId(position.id)
        return
      }
      if (kind === "claim") {
        setClaimPositionId("")
      }
      if ((kind === "supply" || kind === "remove" || kind === "claim") && !embedded && typeof window !== "undefined") {
        const url = actionPagePath("borrow", kind, { market: poolId, ...actionReturnParams() })
        replaceActionAddress(url)
      }
    },
    [
      activeMarketId,
      assetId,
      chooseAsset,
      debtPositions,
      embedded,
      initialAmount,
      kind,
      replaceBorrowUrl,
      router,
      scopeCollateralToAsset,
      session.state,
      walletId,
    ],
  )

  const networkMode = useNetworkMode()
  const [pickerOpenedBeforeWallet] = useState(
    () =>
      kind === "borrow" &&
      networkMode === "sandbox" &&
      stage === "select" &&
      shouldShowActionSessionLoading(session.isHydrated),
  )
  const selectItems = useMemo(() => {
    if (kind === "repay") return repaySelectItemsForWallet(session, walletId)
    if (kind === "claim") return claimSelectItemsForWallet(session, walletId)
    if (kind === "supply") return supplySelectItemsForWallet(session, walletId)
    if (kind === "remove") return removeSelectItemsForWallet(session, walletId)
    const listedMarketId = pickerOpenedBeforeWallet ? undefined : selectMarketId || undefined
    const items = borrowSelectItemsForMarket(session, listedMarketId, walletId, t)
    const linkedMarketId = !initialAssetId && resolvedInitialMarket ? resolvedInitialMarket : undefined
    if (listedMarketId || !linkedMarketId) return items
    const linkedIds = new Set(session.getBorrowableAssetsForMarket(linkedMarketId).map((asset) => asset.id))
    return [...items.filter((item) => linkedIds.has(item.id)), ...items.filter((item) => !linkedIds.has(item.id))]
  }, [initialAssetId, kind, pickerOpenedBeforeWallet, resolvedInitialMarket, selectMarketId, session, t, walletId])

  const borrowAssetOptions = useMemo(() => {
    if (kind !== "borrow") return undefined
    const options = session.getBorrowableAssetsForMarket(activeMarketId).map((asset) => ({
      id: asset.id,
      label: asset.symbol,
      symbol: asset.symbol,
    }))
    return options.length > 1 ? options : undefined
  }, [activeMarketId, kind, session])

  const marketLabel = useMemo(() => {
    const market = session.marketSummaries.find((entry) => entry.id === marketId)
    return market ? formatBorrowMarketLabel(market) : "Collateral pool"
  }, [marketId, session.marketSummaries])

  const creditScopeLabel = useMemo(() => {
    const scopedMarketId = kind === "borrow" ? activeMarketId : (debtPosition?.marketId ?? marketId ?? activeMarketId)
    const market = scopedMarketId ? session.state.markets[scopedMarketId] : null
    if (!market) return null
    return market.spokeName?.trim() || market.display.venue || market.spokeId
  }, [activeMarketId, debtPosition?.marketId, kind, marketId, session.state.markets])

  const repayAssetOptions = useMemo(() => {
    if (kind !== "repay" || !debtPosition) return undefined
    const options = debtPositions
      .filter((position) => position.marketId === debtPosition.marketId)
      .map((position) => {
        const asset = session.state.assets[position.assetId]
        const debtUsd = usd6ToNumber(currentDebtValueUsd6(position))
        return {
          id: position.id,
          label: asset?.symbol ?? "Asset",
          symbol: asset?.symbol ?? "Asset",
          sublabel: formatActionUsd(debtUsd),
        }
      })
    return options.length > 1 ? options : undefined
  }, [debtPosition, debtPositions, kind, session.state.assets])

  // Outstanding debt for the selected repay position, resolved off the state (not the async preview) so the "Outstanding debt" hint and Max show on the empty step too.
  const repayDebtHint = useMemo(() => {
    if (kind !== "repay" || !debtPosition) return null
    const priceUsd = usd6ToNumber(debtUnitPriceUsd6(session.state, debtPosition))
    const debtUsd = usd6ToNumber(currentDebtValueUsd6(debtPosition))
    const maxTokens = priceUsd > 0 ? debtUsd / priceUsd : debtUsd
    const symbol = session.state.assets[debtPosition.assetId]?.symbol
    return {
      debtUsd,
      // In the debt token, the unit typed into the field ("944.83 USDC", not "$944.70").
      valueLabel:
        priceUsd > 0 && symbol ? formatActionAmount(maxTokens, symbol, 4) : formatActionUsd(debtUsd, { exact: true }),
      maxTokens,
    }
  }, [kind, debtPosition, session.state.assets])

  // "Available to borrow" and Max on the empty step, as Withdraw and Repay show theirs: the safe maximum Portfolio shows, capped by the asset's liquidity, in the borrow token.
  const borrowHint = useMemo(() => {
    if (kind !== "borrow" || !resolvedBorrowAssetId || !activeMarketId) return null
    const asset = session.state.assets[resolvedBorrowAssetId]
    const priceUsd = usd6ToNumber(asset?.snapshot.priceUsd6 ?? 0n)
    if (!asset || priceUsd <= 0) return null
    const capUsd = Math.min(
      availableToBorrowUsd(session.state, walletId, activeMarketId, pledgeFor(activeMarketId).pledgeLpUsd6),
      assetAvailableUsd(session.state, resolvedBorrowAssetId) ?? Number.POSITIVE_INFINITY,
    )
    const maxTokens = Math.max(0, capUsd) / priceUsd
    // Floored as Max fills the field: "1,581.65" read beside a Max of 1,581.64.
    const shownTokens = maxTokens >= 0.01 ? Number(maxFillAmount(maxTokens, 2)) : maxTokens
    return { maxTokens, valueLabel: formatActionAmount(shownTokens, asset.symbol, 4) }
  }, [kind, resolvedBorrowAssetId, activeMarketId, pledgeFor, session.state, walletId])

  const claimAssetOptions = useMemo(() => {
    if (kind !== "claim") return undefined
    const options = claimSelectItemsForWallet(session, walletId).map((item) => ({
      id: item.id,
      label: item.name,
      symbol: item.symbol,
      sublabel: item.trailingLabel,
    }))
    return options.length > 1 ? options : undefined
  }, [kind, session, walletId])

  const supplyPairSymbols = useMemo(() => {
    if (kind !== "supply" && kind !== "remove") return null
    const market = session.state.markets[marketId]
    const visuals = market?.display.visuals
    if (visuals && visuals.length >= 2) return [visuals[0]!.symbol, visuals[1]!.symbol] as const
    return lpPairSymbols ?? null
  }, [kind, lpPairSymbols, marketId, session.state.markets])

  const pinnedSupplyMarketId = kind === "supply" && initialMarketId && !hasInvalidInitialMarket ? initialMarketId : undefined
  const supplyItems = useMemo(
    () => (kind === "supply" ? supplySelectItemsForWallet(session, walletId, pinnedSupplyMarketId) : []),
    [kind, pinnedSupplyMarketId, session, walletId],
  )

  const supplyAssetOptions = useMemo(() => {
    if (kind !== "supply") return undefined
    const options = supplyItems.map((item) => {
      const market = session.state.markets[item.id]
      const visuals = market?.display.visuals ?? []
      return {
        id: item.id,
        label: item.name,
        symbol: visuals[0]?.symbol ?? item.symbol,
        borrowSymbol: visuals[1]?.symbol,
        sublabel: item.sublabel,
      }
    })
    return options.length > 1 || (options.length === 1 && options[0]!.id !== marketId) ? options : undefined
  }, [kind, marketId, session.state.markets, supplyItems])

  // The wallet holds no LP in the shown market: one status line says so and the main button gets LP, instead of an empty amount that can never pledge.
  const lpMissing = useMemo(() => {
    if (!pinnedSupplyMarketId || !isAddress(walletId) || walletReading) return false
    if (supplyItems.some((item) => item.id === marketId)) return false
    return Boolean(session.state.markets[marketId])
  }, [marketId, pinnedSupplyMarketId, session.state.markets, supplyItems, walletId, walletReading])

  const lpSource = networkMode === "sandbox" ? "venue-pools" : isTestNetwork(networkMode) ? "faucet" : "venue"
  const walletTokens = useConvexProductWalletBalances(lpSource === "faucet" && lpMissing ? walletId : null)
  const sandboxFeeHoldings = useConvexProductWalletBalances(
    networkMode === "sandbox" && (kind === "supply" || kind === "remove" || kind === "borrow") ? walletId : null,
  )
  const lpFeeHoldingsRef = useRef<NonNullable<LpFeeHoldings>["rows"] | null>(null)
  const feePriceFor = useCanonicalPriceFor()
  lpFeeHoldingsRef.current =
    sandboxFeeHoldings
      ?.filter((row) => row.sourceType === "wallet")
      .map((row) => {
        const price = feePriceFor(row.assetId)
        return price ? { ...row, valueUsd: row.amount * price } : row
      }) ?? null
  // What the wallet holds of the debt token, so Repay's Max never asks for more than it can pay. Null until it is read.
  const repayHoldings = useConvexProductWalletBalances(kind === "repay" && isAddress(walletId) ? walletId : null)
  const repayAssetId = debtPosition?.assetId.toLowerCase()
  const repaySymbol = debtPosition ? session.state.assets[debtPosition.assetId]?.symbol.toLowerCase() : undefined
  const repayWalletBalance = useMemo(() => {
    if (kind !== "repay" || !repayAssetId || !repayHoldings || !isAddress(walletId)) return null
    return walletHoldingOf(repayHoldings, repayAssetId, repaySymbol)
  }, [kind, repayAssetId, repayHoldings, repaySymbol, walletId])
  const lpStepReading = lpSource === "faucet" && lpMissing && walletTokens === undefined
  const walletFunded = Boolean(walletTokens?.some((balance) => balance.sourceType === "wallet" && balance.amount > 0))
  const poolHref = usePoolVenueHref(marketId, lpSource === "venue" && lpMissing)
  const venueHref =
    lpSource === "venue-pools" ? venuePoolsPageHref(session.state.markets[marketId]?.display.venue) : poolHref
  const lpDex = useMemo(
    () => dexLinksFor({ venue: session.state.markets[marketId]?.display.venue, chainLabel: "", realNetwork: false }),
    [marketId, session.state.markets],
  )
  const [lpMint, setLpMint] = useState<{ marketId: string; state: "pending" | "failed" } | null>(null)
  const getLp = session.getLp
  const handleGetLp = useCallback(() => {
    if (!getLp || !marketId) return
    setLpMint({ marketId, state: "pending" })
    getLp(marketId).then(
      () => {
        setLpMint(null)
        setLpRefresh((n) => n + 1)
        window.setTimeout(() => setLpRefresh((n) => n + 1), 1_000)
      },
      () => setLpMint({ marketId, state: "failed" }),
    )
  }, [getLp, marketId])
  const faucetLpMarket = useMemo(
    () => (lpSource === "faucet" && walletId ? chainBorrowRefs(walletId)?.markets?.find((m) => m.poolSlug === marketId) : undefined),
    [lpSource, walletId, marketId],
  )
  const handleFaucetLp = useCallback(() => {
    if (!faucetLpMarket || !walletId || !marketId) return
    setLpMint({ marketId, state: "pending" })
    grantMarketLp(walletId, faucetLpMarket).then(
      () => {
        setLpMint(null)
        setLpRefresh((n) => n + 1)
      },
      () => setLpMint({ marketId, state: "failed" }),
    )
  }, [faucetLpMarket, walletId, marketId])
  const lpMintState = lpMint?.marketId === marketId ? lpMint.state : null

  const selectSupplyMarket = useCallback(
    (id: string) => {
      const item = supplyItems.find((entry) => entry.id === id)
      if (!item) return
      setMarketId(id)
      setAmount("")
      setStage("configure")
    },
    [supplyItems],
  )

  // Only while the pledge is being set up: a pledge that used up this pool's LP keeps its receipt, never jumps to another pool.
  const settingUp = stage === "configure" || stage === "select"
  const samePairItemId = useMemo(() => {
    if (!lpMissing || !settingUp) return null
    return samePairSupplyItem(marketId, supplyItems, session.state.markets)
  }, [lpMissing, marketId, session.state.markets, settingUp, supplyItems])
  useEffect(() => {
    if (samePairItemId) selectSupplyMarket(samePairItemId)
  }, [samePairItemId, selectSupplyMarket])

  const assetSymbol = useMemo(() => {
    if (kind === "remove" || kind === "supply") {
      return formatBorrowLpSymbolLabel(session.state.markets[marketId])
    }
    const resolvedAssetId =
      resolvedBorrowAssetId || (assetId ? resolveBorrowAssetId(session.state, assetId, activeMarketId) : "")
    if (resolvedAssetId) {
      return session.state.assets[resolvedAssetId]?.symbol ?? previewUi?.amountLabel.split(" ").slice(-1)[0]
    }
    if (debtPosition) return session.state.assets[debtPosition.assetId]?.symbol
    if (assetSymbolHint) return assetSymbolHint
    const market = session.state.markets[marketId]
    return market?.display.visuals[0]?.symbol ?? "Asset"
  }, [
    assetSymbolHint,
    activeMarketId,
    assetId,
    debtPosition,
    kind,
    previewUi?.amountLabel,
    resolvedBorrowAssetId,
    session.state.assets,
    session.state.markets,
  ])

  useEffect(() => {
    if (initialPositionId) setClaimPositionId(initialPositionId)
    if (initialPositionId && kind === "remove") setRemovePositionId(initialPositionId)
  }, [initialPositionId, kind])

  const linkedRewardMarket =
    initialPositionId && kind === "claim"
      ? session.state.accounts[walletId]?.rewardPositions.find((position) => position.id === initialPositionId)
          ?.marketId
      : undefined
  useLayoutEffect(() => {
    if (!linkedRewardMarket) return
    setMarketId(linkedRewardMarket)
    setStage((current) => (current === "select" ? "configure" : current))
  }, [linkedRewardMarket])

  useLayoutEffect(() => {
    if (kind !== "remove" || !removePosition?.positionKey) return
    setMarketId(removePosition.marketId)
    setStage((current) => (current === "select" ? "configure" : current))
  }, [kind, removePosition?.id, removePosition?.marketId, removePosition?.positionKey])

  useEffect(() => {
    if (initialDebtId) setDebtPositionId(initialDebtId)
  }, [initialDebtId])

  const onlyDebtId = kind === "repay" && selectItems.length === 1 ? selectItems[0]!.id : null
  useLayoutEffect(() => {
    if (!onlyDebtId || debtPositionId || initialMarketId || initialDebtId || initialAssetId) return
    setDebtPositionId(onlyDebtId)
  }, [debtPositionId, initialAssetId, initialDebtId, initialMarketId, onlyDebtId])

  const onlyChoiceRef = useRef(false)
  const onlyChoiceId =
    kind !== "borrow" && kind !== "repay" && !embedded && !walletReading && selectItems.length === 1
      ? selectItems[0]!.id
      : null
  useLayoutEffect(() => {
    if (!onlyChoiceId || onlyChoiceRef.current || stage !== "select") return
    onlyChoiceRef.current = true
    const account = session.state.accounts[walletId]
    if (kind === "claim") {
      const claim = account?.rewardPositions.find((entry) => entry.id === onlyChoiceId)
      if (!claim) return
      setClaimPositionId(onlyChoiceId)
      setMarketId(resolveClaimMarketId(claim.marketId))
    } else if (kind === "remove") {
      const position = account?.collateralPositions.find((entry) => entry.id === onlyChoiceId)
      if (position) setRemovePositionId(position.id)
      setMarketId(position?.marketId ?? onlyChoiceId)
    } else setMarketId(onlyChoiceId)
    setStage("configure")
  }, [kind, onlyChoiceId, session.state.accounts, stage, walletId])

  useEffect(() => {
    if (embedded || kind !== "borrow" || !assetId) return
    const resolvedMarket = resolveBorrowMarketForAsset(session, assetId, marketId)
    if (resolvedMarket && resolvedMarket !== marketId) {
      setMarketId(resolvedMarket)
    }
  }, [assetId, embedded, kind, marketId, session])

  useLayoutEffect(() => {
    if (embedded || !initialAssetId) return
    if (lastInitialAssetIdRef.current === initialAssetId) return
    lastInitialAssetIdRef.current = initialAssetId
    const resolved = resolveBorrowAssetId(session.state, initialAssetId, resolvedInitialMarket)
    if (resolved && resolved !== assetId) {
      setAssetId(resolved)
    }
    if (stage === "select") {
      setStage("configure")
    }
  }, [assetId, embedded, initialAssetId, resolvedInitialMarket, session.state, stage])

  useEffect(() => {
    if (kind !== "borrow" || !activeMarketId || borrowTokens.length === 0) return
    // Waiting for the user to choose another asset: never pick one for them.
    if (!assetId && unavailableAsset) return

    const currentResolved = assetId ? borrowAssetForPool(session.state, assetId, activeMarketId).assetId : ""
    if (currentResolved && borrowTokens.some((token) => token.id === currentResolved)) {
      if (assetId !== currentResolved) setAssetId(currentResolved)
      return
    }

    const routeAssetId = initialAssetId ? resolveBorrowAssetId(session.state, initialAssetId, activeMarketId) : ""
    if (routeAssetId && borrowTokens.some((token) => token.id === routeAssetId)) {
      if (assetId !== routeAssetId) setAssetId(routeAssetId)
      return
    }

    if (assetId) {
      setUnavailableAsset(session.state.assets[assetId]?.symbol ?? assetId)
      setAssetId("")
      return
    }
    setAssetId(borrowTokens[0]!.id)
  }, [activeMarketId, assetId, borrowTokens, initialAssetId, kind, session.state, unavailableAsset])

  useLayoutEffect(() => {
    if (embedded || !initialMarketId) return
    if (lastInitialMarketIdRef.current === initialMarketId) return
    lastInitialMarketIdRef.current = initialMarketId
    if (marketId !== initialMarketId) {
      setMarketId(initialMarketId)
    }
    if ((kind === "supply" || kind === "remove" || kind === "repay" || resolvedInitialAsset) && stage === "select") {
      setStage("configure")
    }
  }, [embedded, initialMarketId, kind, marketId, resolvedInitialAsset, stage])

  useLayoutEffect(() => {
    if (embedded || kind !== "supply" || !initialMarketId || hasInvalidInitialMarket) return
    setMarketId(initialMarketId)
    setStage((current) => (current === "select" ? "configure" : current))
  }, [embedded, kind, initialMarketId, hasInvalidInitialMarket])

  useEffect(() => {
    if (pledgeInPlace && kind === "borrow" && pledgeLp) return
    if (initialAssetId && resolvedInitialMarket) {
      setMarketId(resolvedInitialMarket)
    }
  }, [initialAssetId, kind, pledgeInPlace, pledgeLp, resolvedInitialMarket])

  useLayoutEffect(() => {
    if (embedded || kind !== "borrow" || !resolvedInitialAsset || !resolvedInitialMarket) return
    setAssetId(resolvedInitialAsset)
    setStage((current) => (current === "select" ? "configure" : current))
  }, [embedded, kind, resolvedInitialAsset, resolvedInitialMarket])

  useEffect(() => {
    if (kind === "remove" || kind === "claim" || kind === "supply") return
    if (debtPosition?.marketId) setMarketId(debtPosition.marketId)
  }, [debtPosition?.marketId, kind])

  useEffect(() => {
    if (embedded || kind !== "supply" || initialMarketId || marketId) return
    const items = supplySelectItemsForWallet(session, walletId)
    if (items.length === 1) {
      setMarketId(items[0]!.id)
    }
  }, [embedded, initialMarketId, kind, marketId, session, walletId])

  // An asset page's picker keeps to the markets that lend its asset (never an unrelated one), and a pool page's sidebar keeps its pool.
  const defaultMarketId = picker?.defaultId ?? null
  const marketHeld = Boolean(marketId && picker && keepsMarket(marketId))
  const linkedPoolSettledRef = useRef(false)
  useEffect(() => {
    // Only while the action is being set up: a removal that empties its pool, or a borrow being sent, never moves the form or the address to another market.
    if (stage !== "configure" && stage !== "select") return
    if (!picker || !borrowAccounts.loaded || session.lpBalancesLoaded === false || isHomeZeroState || lockedToPage || guestAssetCard) return
    if ((kind === "remove" || kind === "claim") && initialMarketId && !linkedPoolSettledRef.current) {
      const pledgedThere =
        borrowAccounts.supplies.some((supply) => supply.pool.id === initialMarketId) ||
        session.collateralPools.some((pool) => pool.id === initialMarketId)
      if (pledgedThere || !session.positionsLoaded) {
        if (marketId !== initialMarketId) setMarketId(initialMarketId)
        if (pledgedThere && session.positionsLoaded) {
          linkedPoolSettledRef.current = true
          setStage((current) => (current === "select" ? "configure" : current))
        }
        return
      }
    }
    if (marketHeld || !defaultMarketId || defaultMarketId === marketId) return
    if (scopeCollateralToAsset || (stage === "select" && kind !== "borrow")) setMarketId(defaultMarketId)
    else handlePoolChange(defaultMarketId)
  }, [borrowAccounts.loaded, borrowAccounts.supplies, defaultMarketId, guestAssetCard, initialMarketId, isHomeZeroState, kind, lockedToPage, marketHeld, marketId, scopeCollateralToAsset, session.collateralPools, session.lpBalancesLoaded, session.positionsLoaded, stage])

  const pledgePickedRef = useRef(false)
  useEffect(() => {
    if (!pledgeInPlace || kind !== "borrow" || pledgePickedRef.current || !picker) return
    if (!borrowAccounts.loaded || !session.positionsLoaded) return
    const wanted = assetId.trim()
    const lends = (id: string) => {
      const first = selectHomeBorrowTokensForMarket(session.state, walletId, id)[0]?.id
      return Boolean(first) && (!wanted || borrowAssetForPool(session.state, wanted, id, first).unavailableSymbol === null)
    }
    const held = picker.rows.filter((row) => row.source === "wallet" && lends(row.pool.id))
    const namedUnpledged =
      Boolean(initialMarketId) &&
      held.some((row) => row.pool.id === initialMarketId) &&
      !(session.state.accounts[walletId]?.collateralPositions ?? []).some((position) => position.marketId === initialMarketId)
    if (defaultMarketId && !namedUnpledged) return
    const row = held.find((entry) => entry.pool.id === initialMarketId) ?? held[0]
    const usd6 = row ? (walletLpBalancesUsd6?.[row.pool.id] ?? 0n) : 0n
    if (!row || usd6 <= 0n) return
    pledgePickedRef.current = true
    setMarketId(row.pool.id)
    setPledgeLp({ marketId: row.pool.id, usd6 })
    const first = selectHomeBorrowTokensForMarket(session.state, walletId, row.pool.id)[0]?.id
    setAssetId(borrowAssetForPool(session.state, assetId, row.pool.id, first).assetId)
  }, [assetId, borrowAccounts.loaded, defaultMarketId, initialMarketId, kind, picker, pledgeInPlace, session.positionsLoaded, session.state, walletId, walletLpBalancesUsd6])

  useEffect(() => {
    if (stage !== "configure" && stage !== "review" && stage !== "error") return undefined
    if (lpSyncing) return undefined
    let cancelled = false
    const key = JSON.stringify([
      deferredAmount,
      deferredPercent,
      kind,
      walletId,
      activeMarketId,
      resolvedBorrowAssetId,
      debtPosition?.id,
      claimPositionId,
      removePositionId,
      walletLpKey,
    ])
    // The review reads the gas of the calls this intent sends, live (network-cost.ts), once it opens.
    const estimateNetworkGas = session.estimateNetworkGas
    const setPreviewUi = (value: ActionPreviewUi | null, intent?: BorrowTransactionIntent) =>
      setPreviewResult({ key, value: value && intent && estimateNetworkGas ? { ...value, liveGas: () => estimateNetworkGas(intent) } : value })
    const safeAmount = parsePositiveActionAmount(deferredAmount) ?? 0

    if (kind === "borrow") {
      const resolvedAssetId = resolvedBorrowAssetId
      const borrowAsset = resolvedAssetId ? session.state.assets[resolvedAssetId] : undefined
      const priceUsd = borrowAsset ? usd6ToNumber(borrowAsset.snapshot.priceUsd6) : 0
      if (!resolvedAssetId || !borrowAsset || priceUsd <= 0 || safeAmount <= 0) {
        setPreviewUi(null)
        return undefined
      }
      // The typed amount is a TOKEN quantity; the credit engine denominates debt in USD, so price it with the live oracle before previewing/executing.
      const usdValue = safeAmount * priceUsd
      void session
        .previewTransaction(
          session.createIntent({
            type: "borrow",
            walletId,
            marketId: activeMarketId,
            assetId: resolvedAssetId,
            amountUsd6: parseFixed(usdValue.toFixed(6), 6),
            ...pledgeFor(activeMarketId),
          }),
        )
        .then((preview) => {
          if (cancelled) return
          const token = session
            .getBorrowableAssetsForMarket(activeMarketId)
            .find((entry) => entry.id === resolvedAssetId)
          const borrowMarket = session.state.markets[activeMarketId]
          const liquidationThresholdPct = borrowMarket
            ? wadToPercent(borrowMarket.riskConfig.liquidationThresholdWad)
            : undefined
          // Max borrow respects the collateral factor: pre-borrow available credit is the safe cap the credit engine will allow.
          const maxBorrowUsd = maxBorrowAfterPledge(preview, Boolean(pledgeFor(activeMarketId).pledgeLpUsd6))
          setPreviewUi(
            mapBorrowTransactionPreviewToActionUi(preview, {
              position: positionYield(session.state, walletId, activeMarketId, resolvedBorrowAssetId),
              symbol: token?.symbol ?? "Asset",
              amountUsd: usdValue,
              priceUsd,
              marketLabel,
              ratePct: token?.borrowApr ?? 0,
              riskPremiumBps: borrowMarket?.listPremiumBps,
              balanceLabel: "Available to borrow",
              balanceUsd: maxBorrowUsd,
              liquidationThresholdPct,
              maxBorrowUsd,
              ...pledgeOptions(
                session,
                activeMarketId,
                pledgeFor(activeMarketId).pledgeLpUsd6,
                lpFeeHoldingsFor(session, activeMarketId, lpFeeHoldingsRef.current),
              ),
              availableLiquidityUsd: assetAvailableUsd(session.state, resolvedAssetId),
              creditScopeLabel: creditScopeLabel ?? undefined,
            }),
            preview.intent,
          )
        })
        .catch(() => {
          if (!cancelled) setPreviewUi(null)
        })
      return () => {
        cancelled = true
      }
    }

    if (kind === "supply") {
      if (safeAmount <= 0) {
        setPreviewUi(null)
        return undefined
      }
      void session
        .previewTransaction(
          session.createIntent({
            type: "supplyCollateral",
            walletId,
            marketId,
            amountUsd6: pledgeAmountUsd6(
              parseFixed(safeAmount.toFixed(6), 6),
              session.state.accounts[walletId]?.walletLpBalancesUsd6[marketId] ?? 0n,
            ),
          }),
        )
        .then((preview) => {
          if (cancelled) return
          setPreviewUi(
            supplyPreviewUi(preview, {
              session,
              walletId,
              marketId,
              amountUsd: safeAmount,
              marketLabel,
              creditScopeLabel,
              lpFeeHoldings: lpFeeHoldingsFor(session, marketId, lpFeeHoldingsRef.current),
            }),
            preview.intent,
          )
        })
        .catch(() => {
          if (!cancelled) setPreviewUi(null)
        })
      return () => {
        cancelled = true
      }
    }

    if (kind === "repay") {
      const repay = debtPosition ? repayUsdForTokenAmount(session.state, debtPosition, safeAmount, currentDebtValueUsd6(debtPosition)) : null
      if (safeAmount <= 0 || !debtPosition || !repay) {
        setPreviewUi(null)
        return undefined
      }
      const { priceUsd: repayPriceUsd, amountUsd: repayAmountUsd } = repay
      const repayPreview = buildRepayPreviewModel(session.state, walletId, debtPosition.id, repayAmountUsd)
      void session
        .previewTransaction(
          session.createIntent({
            type: "repay",
            walletId,
            debtPositionId: debtPosition.id,
            assetId: debtPosition.assetId,
            amountUsd6: parseFixed(repayAmountUsd.toFixed(6), 6),
            at: Date.now(),
          }),
        )
        .then((preview) => {
          if (cancelled) return
          const token = session.state.assets[debtPosition.assetId]
          setPreviewUi(
            mapBorrowRepayPreviewToActionUi(preview, {
              position: debtPosition.marketId
                ? positionYield(session.state, walletId, debtPosition.marketId, debtPosition.assetId)
                : undefined,
              symbol: token?.symbol ?? "Asset",
              amountUsd: repayAmountUsd,
              priceUsd: repayPriceUsd,
              marketLabel,
              selectedDebtUsd: repayPreview.remainingDebtUsd,
              yearlyInterestSavedUsd: repayPreview.yearlyInterestSavedUsd,
              creditScopeLabel: creditScopeLabel ?? undefined,
              exceedsDebt: repayPreview.exceedsDebt,
              walletBalance: repayWalletBalance,
            }),
            preview.intent,
          )
        })
        .catch(() => {
          if (!cancelled) setPreviewUi(null)
        })
      return () => {
        cancelled = true
      }
    }

    if (kind === "remove") {
      const percentBps = parseActionPercentBps(deferredPercent)
      const position = removePosition
      if (percentBps == null || !position) {
        setPreviewUi(null)
        return undefined
      }
      const pct = percentBps / 100
      const removePreview = buildWithdrawPreviewModel(session.state, walletId, marketId, pct)
      void session
        .previewTransaction(
          session.createIntent({
            type: "removeCollateral",
            walletId,
            positionId: position.id,
            percentBps,
          }),
        )
        .then((preview) => {
          if (cancelled) return
          setPreviewUi(
            mapBorrowRemovePreviewToActionUi(preview, {
              position: positionYield(session.state, walletId, marketId),
              percent: pct,
              safePercent: removePreview.safePercent,
              removeUsd: removePreview.removeUsd,
              marketLabel,
              creditScopeLabel: creditScopeLabel ?? undefined,
              poolLabel: session.state.markets[marketId]?.display.name ?? marketLabel,
              collateralSymbol: session.state.markets[marketId]?.display.visuals[0]?.symbol ?? "LP",
              lpFeeHoldings: lpFeeHoldingsFor(session, marketId, lpFeeHoldingsRef.current),
            }),
            preview.intent,
          )
        })
        .catch(() => {
          if (!cancelled) setPreviewUi(null)
        })
      return () => {
        cancelled = true
      }
    }

    if (kind === "claim") {
      if (isHomeZeroState && !marketId) {
        setPreviewUi(null)
        return undefined
      }
      const positions = resolveClaimPositions(session, walletId, marketId, claimPositionId)
      const selections = selectionsFromPositions(positions)
      const claimPreview = buildHomeClaimPreview(session.state, walletId, positions, selections, safeAmount || null)
      const claimAction = buildClaimBorrowAction(walletId, claimPreview)
      setPreviewUi(
        mapBorrowRewardsClaimPreviewToActionUi({
          allowed: claimPreview.hasSelection && claimPreview.effectiveClaimUsd > 0,
          claimUsd: claimPreview.effectiveClaimUsd,
          marketLabel,
          tokenTotals: claimPreview.tokenTotals,
          networkCostUsd: claimCostUsd,
          blockedReason:
            claimPreview.hasSelection && claimPreview.effectiveClaimUsd > 0
              ? null
              : claimPreview.hasSelection || positions.length === 0
                ? "No fees yet"
                : "Select fees",
        }),
        claimAction && estimateNetworkGas ? session.createIntent(claimAction) : undefined,
      )
    }
    return undefined
  }, [
    activeMarketId,
    claimCostUsd,
    pledgeFor,
    deferredAmount,
    removePositionId,
    assetId,
    claimPositionId,
    removePosition,
    creditScopeLabel,
    debtPosition,
    isHomeZeroState,
    kind,
    marketId,
    marketLabel,
    deferredPercent,
    resolvedBorrowAssetId,
    session,
    stage,
    walletId,
    repayWalletBalance,
    walletLpKey,
    lpSyncing,
  ])

  useLayoutEffect(() => {
    // Editing inputs after a failed submit clears the stale error banner and drops back to configure, so the CTA is actionable again instead of stuck showing the old error.
    setOutcome(null)
    setStage((prev) => (prev === "error" ? "configure" : prev))
  }, [amount, assetId, claimPositionId, debtPositionId, marketId, percent])

  const canGoBackToSelect = useMemo(() => {
    if (embedded) return false
    if (kind === "borrow" && !resolvedInitialAsset) return true
    if (kind === "supply" && !initialMarketId && supplyItems.length > 1) return true
    if (kind === "remove" && !initialMarketId && !initialPositionId && selectItems.length > 1) return true
    if (
      kind === "claim" &&
      claimSelectItemsForWallet(session, walletId).length > 1 &&
      !initialMarketId &&
      !initialPositionId
    )
      return true
    return false
  }, [
    debtPositions.length,
    embedded,
    initialMarketId,
    initialPositionId,
    initialDebtId,
    kind,
    resolvedInitialAsset,
    selectItems.length,
    session,
    supplyItems.length,
    walletId,
  ])

  // The history as it stood before this submit: a success already in it belongs to an earlier action. The same borrow twice within seconds showed the first one's receipt and hash as the second's.
  const earlierHistory = useRef<ReadonlySet<string>>(new Set())
  useLayoutEffect(() => {
    if (!isProcessingStage(stage)) earlierHistory.current = new Set(session.transactionHistory.map((item) => item.id))
  }, [session.transactionHistory, stage])

  useLayoutEffect(() => {
    if (previewUi == null || successUi != null) return
    if (!isProcessingStage(stage)) return

    const minTimestamp = Date.now() - 15_000

    const matchingHistory = session.transactionHistory.find((item) => {
      if (item.status !== "success" || item.timestamp < minTimestamp || earlierHistory.current.has(item.id)) return false
      switch (kind) {
        case "borrow":
          if (item.kind !== "borrow") return false
          return item.marketId === activeMarketId && item.assetId === resolvedBorrowAssetId
        case "repay":
          if (item.kind !== "repay") return false
          return debtPosition ? item.assetId === debtPosition.assetId : true
        case "supply":
          if (item.kind !== "deposit") return false
          return item.marketId === marketId
        case "remove":
          if (item.kind !== "withdraw") return false
          return item.marketId === marketId
        case "claim":
          if (item.kind !== "claim") return false
          return item.marketId === marketId
        default:
          return false
      }
    })

    if (!matchingHistory) return

    setSuccessUi({
      ...mapBorrowSuccessToActionUi({
        title: `${descriptor.primaryVerb} successful`,
        receiptHash: matchingHistory.hash ?? null,
        metrics: previewUi.metrics,
        href: dashboardHrefForProduct("borrow"),
        primaryCtaLabel: successDashboardCtaLabel("borrow"),
        preview: previewUi,
        verb: descriptor.primaryVerb,
        feeAction: feeActionForKind(kind),
      }),
      ...(kind === "claim" ? {} : { receiptRows: reviewReceiptRows(previewUi) }),
    })
    setStage("success")
  }, [
    activeMarketId,
    debtPosition,
    descriptor.primaryVerb,
    kind,
    marketId,
    previewUi,
    resolvedBorrowAssetId,
    session.transactionHistory,
    stage,
    successUi,
  ])

  const handleBack = useCallback(() => {
    if (stage === "review") {
      setReviewPreviewUi(null)
      setStage("configure")
      setOutcome(null)
      return
    }
    if (stage === "configure" && canGoBackToSelect) {
      // Back to the pick in place, as the pick itself came: a navigation to the address without it kept this form on
      // screen, amount and all, and a second Back had nowhere to go. A borrow keeps its collateral; the others pick it again.
      setStage("select")
      setAmount("")
      setOutcome(null)
      replaceActionAddress(
        actionPagePath("borrow", kind, { ...(kind === "borrow" && marketId ? { market: marketId } : {}), ...actionReturnParams() }),
      )
      return
    }
    closeAction()
  }, [canGoBackToSelect, closeAction, kind, marketId, setAmount, setOutcome, setStage, stage])

  const handlePrimary = useCallback(async () => {
    const submittedPreviewUi = reviewPreviewUi ?? previewUi
    if (stage === "success") {
      router.push(successUi?.primaryCtaHref ?? dashboardHrefForProduct("borrow"))
      return
    }
    if (stage === "configure") {
      if (!previewUi?.allowed) return
      setReviewPreviewUi(previewUi)
      setStage("review")
      return
    }
    if (stage !== "review" && stage !== "error") return // allow in-place retry from error
    if (!submittedPreviewUi?.allowed) return
    if (await blockWrongNetwork(networkGuardRef.current)) return

    await submit(async () => {
      const safeAmount = parsePositiveActionAmount(amount) ?? 0
      let intent

      if (kind === "borrow") {
        if (!resolvedBorrowAssetId) throw new Error("Select a borrow asset")
        const borrowPriceUsd = usd6ToNumber(session.state.assets[resolvedBorrowAssetId]?.snapshot.priceUsd6 ?? 0n)
        if (borrowPriceUsd <= 0) throw new Error("Missing borrow-asset price")
        intent = session.createIntent({
          type: "borrow",
          walletId,
          marketId: activeMarketId,
          assetId: resolvedBorrowAssetId,
          amountUsd6: parseFixed((safeAmount * borrowPriceUsd).toFixed(6), 6),
          ...pledgeFor(activeMarketId),
        })
      } else if (kind === "supply") {
        intent = session.createIntent({
          type: "supplyCollateral",
          walletId,
          marketId,
          amountUsd6: pledgeAmountUsd6(
            parseFixed(safeAmount.toFixed(6), 6),
            session.state.accounts[walletId]?.walletLpBalancesUsd6[marketId] ?? 0n,
          ),
        })
      } else if (kind === "repay") {
        if (!debtPosition) throw new Error("No debt selected")
        const repay = repayUsdForTokenAmount(session.state, debtPosition, safeAmount, currentDebtValueUsd6(debtPosition))
        if (!repay) throw new Error("Missing repay-asset price")
        intent = session.createIntent({
          type: "repay",
          walletId,
          debtPositionId: debtPosition.id,
          assetId: debtPosition.assetId,
          amountUsd6: parseFixed(repay.amountUsd.toFixed(6), 6),
          // Accrue to now so a full repay covers the interest since the last write.
          at: Date.now(),
        })
      } else if (kind === "claim") {
        const positions = resolveClaimPositions(session, walletId, marketId, claimPositionId)
        const selections = selectionsFromPositions(positions)
        const claimPreview = buildHomeClaimPreview(session.state, walletId, positions, selections, safeAmount || null)
        const action = buildClaimBorrowAction(walletId, claimPreview)
        if (!action) throw new Error("Nothing to claim")
        intent = session.createIntent(action)
      } else {
        const position = removePosition
        if (!position) throw new Error("No collateral selected")
        intent = session.createIntent({
          type: "removeCollateral",
          walletId,
          positionId: position.id,
          percentBps: parseActionPercentBps(percent) ?? 0,
        })
      }

      const preview = await session.previewTransaction(intent)
      if (!preview.allowed) throw new Error(humanizeBlockedReason(preview.validationErrors[0]) ?? "Action unavailable")

      let executionPreviewUi = submittedPreviewUi
      // The token a borrow or a repay receipt counts in, as the review named it.
      let receiptSymbol: string | undefined
      if (kind === "borrow") {
        const token = session
          .getBorrowableAssetsForMarket(activeMarketId)
          .find((entry) => entry.id === resolvedBorrowAssetId)
        const borrowMarket = session.state.markets[activeMarketId]
        const maxBorrowUsd = maxBorrowAfterPledge(preview, Boolean(pledgeFor(activeMarketId).pledgeLpUsd6))
        const priceUsd = usd6ToNumber(session.state.assets[resolvedBorrowAssetId ?? ""]?.snapshot.priceUsd6 ?? 0n)
        receiptSymbol = token?.symbol
        executionPreviewUi = mapBorrowTransactionPreviewToActionUi(preview, {
          position: positionYield(session.state, walletId, activeMarketId, resolvedBorrowAssetId),
          symbol: token?.symbol ?? "Asset",
          amountUsd: priceUsd > 0 ? safeAmount * priceUsd : safeAmount,
          priceUsd,
          marketLabel,
          ratePct: token?.borrowApr ?? 0,
          riskPremiumBps: borrowMarket?.listPremiumBps,
          balanceLabel: "Available to borrow",
          balanceUsd: maxBorrowUsd,
          liquidationThresholdPct: borrowMarket
            ? wadToPercent(borrowMarket.riskConfig.liquidationThresholdWad)
            : undefined,
          maxBorrowUsd,
          ...pledgeOptions(
            session,
            activeMarketId,
            pledgeFor(activeMarketId).pledgeLpUsd6,
            lpFeeHoldingsFor(session, activeMarketId, lpFeeHoldingsRef.current),
          ),
          availableLiquidityUsd: resolvedBorrowAssetId ? assetAvailableUsd(session.state, resolvedBorrowAssetId) : null,
          creditScopeLabel: creditScopeLabel ?? undefined,
        })
      } else if (kind === "supply") {
        executionPreviewUi = supplyPreviewUi(preview, {
          session,
          walletId,
          marketId,
          amountUsd: safeAmount,
          marketLabel,
          creditScopeLabel,
          lpFeeHoldings: lpFeeHoldingsFor(session, marketId, lpFeeHoldingsRef.current),
        })
      } else if (kind === "repay" && debtPosition) {
        const repay = repayUsdForTokenAmount(session.state, debtPosition, safeAmount, currentDebtValueUsd6(debtPosition))
        if (!repay) throw new Error("Missing repay-asset price")
        const { priceUsd: repayPriceUsd, amountUsd: repayAmountUsd } = repay
        const repayModel = buildRepayPreviewModel(session.state, walletId, debtPosition.id, repayAmountUsd)
        receiptSymbol = session.state.assets[debtPosition.assetId]?.symbol
        executionPreviewUi = mapBorrowRepayPreviewToActionUi(preview, {
          position: debtPosition.marketId
            ? positionYield(session.state, walletId, debtPosition.marketId, debtPosition.assetId)
            : undefined,
          symbol: session.state.assets[debtPosition.assetId]?.symbol ?? "Asset",
          amountUsd: repayAmountUsd,
          priceUsd: repayPriceUsd,
          marketLabel,
          selectedDebtUsd: repayModel.remainingDebtUsd,
          yearlyInterestSavedUsd: repayModel.yearlyInterestSavedUsd,
          creditScopeLabel: creditScopeLabel ?? undefined,
          exceedsDebt: repayModel.exceedsDebt,
          walletBalance: repayWalletBalance,
        })
      } else if (kind === "remove") {
        const pct = (parseActionPercentBps(percent) ?? 0) / 100
        const removeModel = buildWithdrawPreviewModel(session.state, walletId, marketId, pct)
        executionPreviewUi = mapBorrowRemovePreviewToActionUi(preview, {
          position: positionYield(session.state, walletId, marketId),
          percent: pct,
          safePercent: removeModel.safePercent,
          removeUsd: removeModel.removeUsd,
          marketLabel,
          poolLabel: session.state.markets[marketId]?.display.name ?? marketLabel,
          collateralSymbol: session.state.markets[marketId]?.display.visuals[0]?.symbol ?? "LP",
          creditScopeLabel: creditScopeLabel ?? undefined,
          lpFeeHoldings: lpFeeHoldingsFor(session, marketId, lpFeeHoldingsRef.current),
        })
      }

      // A price that moved since Review can take the amount past the safe maximum, or past what the account can take.
      if (kind === "borrow" && executionPreviewUi && !executionPreviewUi.allowed) {
        throw new Error(executionPreviewUi.blockedReason ?? "Action unavailable")
      }

      // The card lists the prompts this send plans (a batch turned down since Review is planned again).
      if (preview.walletSteps && !sameWalletSteps(preview.walletSteps, submittedPreviewUi.walletSteps))
        setReviewPreviewUi({ ...submittedPreviewUi, walletSteps: preview.walletSteps })

      const simulated = isSandboxPage()
      const result = await runActionSubmitFlow({
        simulated,
        needsAllowance: false,
        onStage: setStage,
        timeoutMs: 0,
        execute: async (follow) => {
          const pledgeUsd6 = pledgeFor(activeMarketId).pledgeLpUsd6
          if (kind === "borrow" && pledgeUsd6 && preview.intent.simulated) {
            const pledged = await session.executeTransaction(
              session.createIntent({ type: "supplyCollateral", walletId, marketId: activeMarketId, amountUsd6: pledgeUsd6 }),
              follow,
            )
            if (pledged.receipt.status !== "success") return pledged
            const { pledgeLpUsd6: _pledged, ...borrowAction } = preview.intent.payload as Extract<BorrowAction, { type: "borrow" }>
            try {
              return await session.executeTransaction(session.createIntent(borrowAction), follow)
            } catch (error) {
              // The pledge is saved; a borrow that could not be saved says so on screen, never only in the console.
              setPledgeLp(null)
              setOutcome({
                tone: "error",
                title: "Borrow not saved",
                message: "Your LP is pledged, but the borrow could not be saved. Try the borrow again.",
              })
              throw error
            }
          }
          return session.executeTransaction(preview.intent, follow)
        },
      })

      if (result.receipt.status !== "success")
        throw new Error(humanizeBlockedReason(result.receipt.error) ?? "Transaction failed")
      const executedAmountUsd = usd6ToNumber(result.historyItem.executedAmountUsd6)
      const executedPreview = {
        ...executionPreviewUi,
        // A pledge's review already states its value cut to cents, as the field filled it.
        ...(kind === "supply"
          ? {}
          : { amountUsd: executedAmountUsd, amountUsdLabel: formatActionUsd(executedAmountUsd, { exact: true }) }),
        // A Remove receipt reads the dollars removed, not the percentage; its "You received" row says in what.
        ...(kind === "remove" ? { amountLabel: formatActionUsd(executedAmountUsd, { exact: true }) } : {}),
        // A borrow or a repay reads the tokens the transaction moved, in the reviewed token.
        ...((kind === "borrow" || kind === "repay") && result.receipt.executedAmount && receiptSymbol
          ? { amountLabel: formatActionAmount(result.receipt.executedAmount, receiptSymbol, kind === "repay" ? 4 : undefined) }
          : {}),
      }

      const pledgedUsd6 = kind === "borrow" ? pledgeFor(activeMarketId).pledgeLpUsd6 : undefined
      if (pledgedUsd6) setPledgeLp(null)
      setSuccessUi({
        ...mapBorrowSuccessToActionUi({
          title: `${descriptor.primaryVerb} successful`,
          receiptHash: result.receipt.hash ?? null,
          receiptChainId: result.receipt.chainId,
          metrics: executionPreviewUi.metrics,
          ...(kind === "supply" && actionOfHref(closeHref)?.product === "loop"
            ? { href: closeHref, primaryCtaLabel: "Back to Leverage" }
            : { href: dashboardHrefForProduct("borrow"), primaryCtaLabel: successDashboardCtaLabel("borrow") }),
          preview: executedPreview,
          verb: descriptor.primaryVerb,
          feeAction: feeActionForKind(kind),
          feeIncluded: result.receipt.feeIncluded,
        }),
        ...(kind === "claim" ? {} : { receiptRows: reviewReceiptRows(executionPreviewUi) }),
      })
      setStage("success")
    })
  }, [
    activeMarketId,
    pledgeFor,
    amount,
    claimPositionId,
    closeHref,
    debtPosition,
    descriptor.primaryVerb,
    submit,
    blockWrongNetwork,
    kind,
    marketId,
    percent,
    previewUi,
    removePosition,
    resolvedBorrowAssetId,
    reviewPreviewUi,
    router,
    session,
    stage,
    successUi,
    walletId,
  ])

  // Borrow fills the safe credit cap; Repay fills the selected debt exactly; Pledge fills the pool's LP the wallet holds.
  const pledgeAvailableUsd6 =
    kind === "supply" && marketId ? (session.state.accounts[walletId]?.walletLpBalancesUsd6[marketId] ?? 0n) : 0n
  const showActionMax = kind === "borrow" || kind === "repay" || (kind === "supply" && pledgeAvailableUsd6 > 0n)
  const wholePositionPledge = kind === "supply" && networkMode !== "sandbox"
  const pledgeFill = wholePositionPledge && pledgeAvailableUsd6 > 0n ? pledgeFillAmount(pledgeAvailableUsd6) : null
  // The whole position is the only amount: the field shows its value from the start, never a "0" that looks typeable.
  // Only while configuring: a balance read landing at Review or on the receipt never rewrites the pledged amount.
  useEffect(() => {
    if (pledgeFill && stage === "configure") setAmount(pledgeFill)
  }, [pledgeFill, stage])
  const handleActionMax = useCallback(() => {
    // Repay fills the selected debt from its raw USD6 value and price, with or without a preview: the exact amount owed, floored to 6 dp so it leaves no visible dust and never rounds above the debt.
    if (kind === "repay" && debtPosition) {
      const debtUsd6 = currentDebtValueUsd6(debtPosition)
      if (debtUsd6 <= 0n) return
      const priceUsd6 = debtUnitPriceUsd6(session.state, debtPosition)
      const priceUsd = priceUsd6 > 0n ? usd6ToNumber(priceUsd6) : 1
      const debtTokens = usd6ToNumber(debtUsd6) / priceUsd
      const max = repayMaxTokens(debtTokens, priceUsd, repayWalletBalance)
      setAmount(
        max < debtTokens ? maxFillAmount(max, tokenInputDecimals(priceUsd)) : repayMaxFillAmount(debtUsd6, priceUsd6),
      )
      return
    }
    if (kind === "supply") {
      if (pledgeAvailableUsd6 > 0n) setAmount(pledgeFillAmount(pledgeAvailableUsd6))
      return
    }
    const max = previewUi?.maxAmount ?? repayDebtHint?.maxTokens ?? borrowHint?.maxTokens ?? null
    if (max == null || max <= 0) return
    // Borrow's max is a TOKEN quantity (the safe capacity ÷ price, a computed cap with no raw balance behind it), floored to the token's display precision, so it never rounds above the capacity.
    const borrowPriceUsd =
      kind === "borrow" ? usd6ToNumber(session.state.assets[resolvedBorrowAssetId ?? ""]?.snapshot.priceUsd6 ?? 0n) : 0
    setAmount(maxFillAmount(max, kind === "borrow" ? tokenInputDecimals(borrowPriceUsd) : 6))
  }, [
    debtPosition,
    kind,
    pledgeAvailableUsd6,
    repayWalletBalance,
    previewUi?.maxAmount,
    repayDebtHint?.maxTokens,
    borrowHint?.maxTokens,
    resolvedBorrowAssetId,
    session.state.assets,
  ])

  const step = useActionStep()
  // The form is itself from its first paint, never a loading card swapped for it: until the wallet is read it holds 0, takes typing, and its button waits on its neutral words.
  const reading =
    (walletReading || lpStepReading || (picker != null && isAddress(walletId) && !borrowAccounts.loaded)) && !isHomeZeroState
  const borrowHintSettled =
    walletReading || lpStepReading || (picker != null && isAddress(walletId) && !borrowAccounts.loaded) ? null : borrowHint

  // One frame from form to receipt: the page title stays put at every stage, never swapped for a review heading.
  const hideTitle = embedded
  const isHomeLayout = embedded && layout === "home"
  const shellDensity = sidebar ? "sidebar" : isHomeLayout ? "home" : "default"
  const borrowNeedsCollateral = isHomeLayout && kind === "borrow" && !activeMarketId
  const useDialogAssetPicker = kind === "borrow" || kind === "repay"
  const pickerTokens = kind === "borrow" ? borrowTokens : kind === "repay" ? repayTokens : undefined
  const pickerSelectedTokenId =
    kind === "borrow"
      ? resolvedBorrowAssetId || assetId
      : kind === "repay"
        ? (debtPosition?.assetId ?? assetId)
        : kind === "claim"
          ? claimPositionId
          : kind === "supply"
            ? marketId
            : assetId
  const lockAssetToPage = sidebar
  const claimOptionsForPage =
    lockAssetToPage && claimAssetOptions
      ? (() => {
          const forPool = claimSelectItemsForWallet(session, walletId)
            .filter((item) => resolveClaimMarketId(item.marketId) === activeMarketId)
            .map((item) => item.id)
          const options = claimAssetOptions.filter((option) => forPool.includes(option.id))
          return options.length > 1 ? options : undefined
        })()
      : claimAssetOptions
  // A wallet with no collateral behind this borrow: the button says so and links to pledging, instead of asking for an amount it can never borrow.
  const shownMarketId = activeMarketId || marketId
  const pledgedHere = (session.state.accounts[walletId]?.collateralPositions ?? []).some(
    (position) => position.marketId === shownMarketId,
  )
  const pledgeStep = (market: string) => ({
    label: t("Pledge LP"),
    ...step("pledge", actionPagePath("borrow", "supply", { ...(market ? { market } : {}), return: closeHref })),
  })
  const pledgeFromPicker = (market: string) => {
    const lpUsd6 = session.state.accounts[walletId]?.walletLpBalancesUsd6[market] ?? 0n
    if ((isHomeLayout || pledgeInPlace) && kind === "borrow" && lpUsd6 > 0n) {
      handlePoolChange(market)
      if (pledgeInPlace) setAmount(amount)
      setPledgeLp({ marketId: market, usd6: lpUsd6 })
      return
    }
    const next = pledgeStep(market)
    if (next.onSelect) next.onSelect()
    else if (next.href) router.push(next.href)
  }
  const borrowWithoutCollateral =
    kind === "borrow" &&
    !pledgeFor(activeMarketId).pledgeLpUsd6 &&
    isAddress(walletId) &&
    session.positionsLoaded &&
    (activePool != null
      ? (activePool.collateralUsd ?? 0) <= 0 && (activePool.borrowPowerUsd ?? 0) <= 0
      : borrowAccounts.loaded && !isHomeZeroState && picker?.defaultId == null)
  const amountVariantUnderCollateral = showCollateralContextBar && kind !== "repay" ? "inset" : "raised"
  const useSupplyWorkspace =
    embedded && isHomeLayout && kind === "supply" && activePool != null && isConfigureVisibleStage(stage)
  const useWorkspaceFields =
    embedded && isHomeLayout && (showCollateralContextBar || (kind === "supply" && activePool != null))
  const collateralBelow = kind === "repay" && showCollateralContextBar && !useWorkspaceFields
  const stackedAmountField =
    useWorkspaceFields && isConfigureVisibleStage(stage) && kind !== "claim" ? (
      kind === "remove" ? (
        <ActionLeverageRuler
          value={percent}
          onChange={setPercent}
          min={0}
          max={100}
          step={1}
          label="Remove"
          valueSuffix="%"
          variant="field"
        />
      ) : (
        <ActionConfigureAmountSection
          verb={descriptor.primaryVerb}
          amount={amount}
          onAmountChange={setAmount}
          preview={previewUi}
          assetSymbol={assetSymbol}
          borrowSymbol={undefined}
          assetOptions={kind === "borrow" ? borrowAssetOptions : kind === "repay" ? repayAssetOptions : undefined}
          selectedAssetId={pickerSelectedTokenId}
          onAssetSelect={(id) => {
            if (kind === "repay") {
              const position =
                debtPositions.find((entry) => entry.id === id) ??
                debtPositions.find((entry) => entry.assetId === id && entry.marketId === marketId)
              if (!position) return
              setDebtPositionId(position.id)
              if (position.marketId) setMarketId(position.marketId)
              setAmount("")
              return
            }
            const selection = resolveBorrowTokenSelection(session, id, selectMarketId)
            if (!selection) return
            chooseAsset(selection.assetId)
            setMarketId(selection.marketId)
            setAmount("")
          }}
          amountVariant="inset"
          hideAssetSelector={kind === "supply"}
          assetPickerVariant={useDialogAssetPicker ? "dialog" : "menu"}
          pickerTokens={useDialogAssetPicker ? pickerTokens : undefined}
          assetPickerDisabled={borrowNeedsCollateral}
          showBalance={showActionMax}
          balanceLabel={
            repayDebtHint ? "Outstanding debt" : kind === "supply" ? "Balance" : borrowHintSettled ? "Available to borrow" : undefined
          }
          balanceValue={
            kind === "supply"
              ? formatActionUsd(Number(pledgeFillAmount(pledgeAvailableUsd6) || 0), { exact: true })
              : // The same figure in the same unit before and after an amount is typed.
                (repayDebtHint?.valueLabel ?? borrowHintSettled?.valueLabel)
          }
          onMax={showActionMax ? handleActionMax : undefined}
        />
      )
    ) : null

  const actionAssetId = kind === "repay" ? (debtPosition?.assetId ?? resolvedBorrowAssetId) : resolvedBorrowAssetId
  const actionAssetUnpriced =
    (kind === "borrow" || kind === "repay") &&
    actionAssetId != null &&
    session.state.assets[actionAssetId] != null &&
    !(session.state.assets[actionAssetId]!.snapshot.priceUsd6 > 0n)
  const removeChoices =
    kind === "remove"
      ? (session.state.accounts[walletId]?.collateralPositions ?? []).filter((position) => position.marketId === marketId)
          .length
      : 0
  const borrowNextStep: ActionNextStep | null = reading
    ? // Nothing known of the wallet yet. A claim has no amount to ask for, so its button waits on its own words.
      kind === "claim"
      ? { reason: t(descriptor.primaryVerb), action: null }
      : null
    :
    // Nothing picked yet on Repay: the button asks for a debt, never "No debt" before a pick (a Loop's debt is repaid from Loop, which the picker's empty state links to).
    kind === "repay" && !debtPosition && !activePool
      ? { reason: t("Select debt"), action: null }
      :
    // No pool picked yet on the Trade tabs: the button names the first step, never "Enter amount".
    !activePool && (kind === "borrow" || kind === "claim" || kind === "remove")
      ? { reason: t("Select pool"), action: null }
      : actionAssetUnpriced
    ? { reason: t(STATUS_LINES.noPrice).replace("{symbol}", assetSymbol), action: null }
    : kind === "repay" && !debtPosition && isAddress(walletId) && session.positionsLoaded
      ? // Nothing borrowed: the button says so, the same on every Repay form, instead of "Borrow Asset".
        { reason: t(STATUS_LINES.pickerNoDebt), action: null }
      : kind === "supply" && lpMissing
        ? {
            ...(lpSource === "faucet" && walletFunded && !faucetLpMarket ? { reason: t(STATUS_LINES.noLp) } : {}),
            retry:
              lpMintState === "failed" && lpSource === "venue-pools" && getLp
                ? handleGetLp
                : lpMintState === "failed" && lpSource === "faucet" && walletFunded && faucetLpMarket
                  ? handleFaucetLp
                  : null,
            action:
              lpMintState === "failed" && (lpSource === "venue-pools" ? getLp : lpSource === "faucet" && walletFunded && faucetLpMarket)
                ? null
                : lpSource === "faucet" && walletFunded && faucetLpMarket
                ? { label: t("Get LP"), onSelect: handleFaucetLp, pending: lpMintState === "pending" }
                : lpSource === "faucet" && walletFunded
                ? null
                : lpSource === "faucet"
                ? testFundsStep(walletId, t("Get test funds"))
                : lpSource === "venue-pools" && getLp
                  ? { label: t("Get LP"), onSelect: handleGetLp, pending: lpMintState === "pending" }
                  : venueHref
                    ? {
                        label: lpDex ? t("Add on {dex}").replace("{dex}", lpDex.name) : t("Add liquidity"),
                        iconSrc: lpDex?.logoSrc || undefined,
                        onSelect: () => void window.open(venueHref, "_blank", "noopener,noreferrer"),
                      }
                    : null,
          }
        : borrowWithoutCollateral
          ? { action: pledgeStep(activePool?.id ?? "") }
          : (kind === "remove" || kind === "claim") && shownMarketId && isAddress(walletId) && session.positionsLoaded && !pledgedHere
            ? // Remove and Collect with nothing pledged say so on a disabled button; "Pledge LP" there read as the tab's own action.
              { reason: t(STATUS_LINES.noLpPledged), action: null }
            : // Several pledged LPs in this market and none picked (the sidebar has no picker): the percentage would
              kind === "remove" && embedded && !removePosition && removeChoices > 1
              ? {
                  action: {
                    label: t("Remove LP"),
                    href: actionPagePath("borrow", "remove", { market: marketId, return: closeHref }),
                  },
                }
            : // Pledged, no fees yet: nothing to do until fees accrue, so a disabled "No fees yet" button, no error banner.
              kind === "claim" && pledgedHere && !((claimableByMarket[shownMarketId] ?? 0) > 0)
              ? { action: null }
              : null

  const collateralContextBar = showCollateralContextBar ? (
    <ActionBorrowContextBar
      kind={kind}
      pool={
        activePool && pledgeFor(activePool.id).pledgeLpUsd6
          ? {
              ...activePool,
              collateralUsd: usd6ToNumber(pledgeFor(activePool.id).pledgeLpUsd6!),
              ownCollateralUsd: usd6ToNumber(pledgeFor(activePool.id).pledgeLpUsd6!),
            }
          : activePool
      }
      pools={collateralPoolOptions}
      debts={debts}
      rows={picker?.rows}
      onPoolChange={handlePoolChange}
      onPledge={pledgeFromPicker}
      browseHref={kind === "borrow" ? "/borrow" : undefined}
      variant={useWorkspaceFields ? "inset" : "card"}
      workspace={useWorkspaceFields}
      waiting={!catalogRead || walletReading}
      amountField={stackedAmountField}
      // Locked from Review on: the quote was built for this collateral, and switching it there left Review showing a quote for the old pool.
      switchable={
        kind !== "supply" &&
        !(sidebar && (kind === "claim" || kind === "remove")) &&
        (stage === "configure" || stage === "error")
      }
    />
  ) : null

  return (
    <ActionPageShell
      mode={embedded ? "embedded" : "page"}
      density={shellDensity}
      title={descriptor.title}
      hideTitle={hideTitle}
      hideClose={embedded}
      closeHref={closeHref}
      flowHeaderStage={!embedded ? stage : undefined}
    >
      {useSupplyWorkspace && activePool ? (
        <ActionBorrowContextBar
          kind="supply"
          pool={activePool}
          pools={collateralPoolOptions}
          debts={debts}
          onPoolChange={(poolId) => {
            setMarketId(poolId)
            setAmount("")
          }}
          variant="inset"
          amountField={stackedAmountField}
          switchable={!initialMarketId && Boolean(supplyAssetOptions) && (stage === "configure" || stage === "error")}
        />
      ) : stage === "review" || collateralBelow ? null : (
        collateralContextBar
      )}

      {stage === "select" && !embedded ? (
        <ActionSelectStage
          items={selectItems}
          loading={kind === "borrow" ? isAddress(walletId) && !session.positionsLoaded : walletReading}
          sectionLabel={
            kind === "supply" ? "Supported pools" : kind === "remove" ? "Your collateral" : "Available assets"
          }
          searchPlaceholder={kind === "supply" || kind === "remove" || kind === "claim" ? "Search pools" : "Search tokens"}
          emptyTitle={
            kind === "claim"
                ? STATUS_LINES.noFees
                : kind === "remove"
                  ? STATUS_LINES.noLpPledged
                  : kind === "supply"
                    ? STATUS_LINES.noLp
                    : STATUS_LINES.nothingToBorrow
          }
          {...(kind === "remove"
            ? {
                emptyAction: {
                  label: t("Pledge LP"),
                  href: actionPagePath("borrow", "supply", {
                    ...(initialMarketId ? { market: initialMarketId } : {}),
                    return: closeHref,
                  }),
                },
              }
            : {})}
          emptyDescription={
            kind === "claim"
                ? STATUS_LINES.nothingToCollect
                : kind === "remove"
                  ? STATUS_LINES.pledgeFirst
                  : kind === "supply"
                    ? STATUS_LINES.getLpFirst
                    : STATUS_LINES.tryAnotherPool
          }
          // The form holds the pick itself, so the address changes in place: a navigation to the page's own address
          // could stay pending after an in-app arrival and hold the step change back with it.
          onSelect={(id) => {
            if (kind === "claim") {
              const claimItem = session.state.accounts[walletId]?.rewardPositions.find((entry) => entry.id === id)
              if (!claimItem) return
              setClaimPositionId(id)
              setMarketId(resolveClaimMarketId(claimItem.marketId))
              setStage("configure")
              replaceActionAddress(
                actionPagePath("borrow", "claim", {
                  position: id,
                  market: resolveClaimMarketId(claimItem.marketId),
                  ...actionReturnParams(),
                }),
              )
              return
            }
            if (kind === "supply") {
              setMarketId(id)
              setStage("configure")
              replaceActionAddress(actionPagePath("borrow", "supply", { market: id, ...actionReturnParams() }))
              return
            }
            if (kind === "remove") {
              const position = session.state.accounts[walletId]?.collateralPositions.find((entry) => entry.id === id)
              const selectedMarket = position?.marketId ?? id
              if (position) setRemovePositionId(position.id)
              setMarketId(selectedMarket)
              // A picked position starts at 0%, never at all of it.
              setPercent("")
              setStage("configure")
              replaceActionAddress(
                actionPagePath("borrow", "remove", {
                  market: selectedMarket,
                  ...(position ? { position: position.id } : {}),
                  ...actionReturnParams(),
                }),
              )
              return
            }
            const selection = resolveBorrowTokenSelection(session, id, selectMarketId)
            if (!selection) {
              router.replace(actionPagePath("borrow", "borrow", { asset: id, ...actionReturnParams() }))
              return
            }
            chooseAsset(selection.assetId)
            setMarketId(selection.marketId)
            setStage("configure")
            replaceBorrowUrl(selection.marketId, selection.assetId)
          }}
        />
      ) : null}

      {isSubmittingStage(stage) ? (
        <ActionProcessingStage
          verb={descriptor.primaryVerb}
          preview={reviewPreviewUi ?? previewUi}
          closeHref={closeHref}
          stage={stage}
        />
      ) : null}

      {stage === "review" && reviewPreviewUi ? (
        <ActionReviewStage
          title={reviewStageTitle(descriptor.primaryVerb)}
          leadBeforeAfter
          amountLabel={kind === "remove" ? undefined : descriptor.primaryVerb}
          amountVariant={useWorkspaceFields ? "inset" : amountVariantUnderCollateral}
          hideHeader
          preview={reviewPreviewUi}
          primaryLabel={descriptor.primaryVerb}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          primaryPending={isPending}
          blockedReason={networkGuard.blockedReason}
          networkCost={networkCost}
          contextCard={collateralContextBar}
        />
      ) : null}

      {stage === "success" && successUi ? (
        <ActionSuccessStage
          success={successUi}
          closeHref={closeHref}
          networkCost={networkCost}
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

      {isConfigureVisibleStage(stage) ? (
        <ActionConfigureStage
          // A full page on a phone: the action in the one bar pinned to the screen's bottom, as Loop's. The whole position or nothing: its figure is filled by a tap, never typed.
          amountReadOnly={wholePositionPledge}
          // The whole position's figure waits as a placeholder until the wallet's LP is read and filled in: never "$0.00" first.
          amountPending={wholePositionPledge && (reading || (pledgeFill !== null && amount !== pledgeFill))}
          networkCost={networkCost}
          stage={stage === "error" ? "configure" : stage}
          verb={descriptor.primaryVerb}
          amount={kind === "remove" ? percent : amount}
          onAmountChange={kind === "remove" ? setPercent : setAmount}
          inputLabel={kind === "remove" ? "Share to remove" : undefined}
          preview={reading ? null : previewUi}
          emptyReason={
            reading
              ? undefined
              : kind === "claim" && pledgedHere && !((claimableByMarket[shownMarketId] ?? 0) > 0)
              ? "No fees yet"
              : actionAssetUnpriced
              ? "Price unavailable"
              : kind === "repay" && !debtPosition
              ? "Nothing to repay"
              : kind === "supply" && lpMissing
                ? STATUS_LINES.nothingToPledge
                : borrowWithoutCollateral
                  ? "No collateral"
                  : kind === "borrow" && unavailableAsset && !assetId
                    ? t(STATUS_LINES.cantBorrow).replace("{symbol}", unavailableAsset)
                    : undefined
          }
          nextStep={borrowNextStep}
          unavailableReason={frozenReason}
          unavailablePending={frozenPending}
          assetSymbol={supplyPairSymbols ? supplyPairSymbols[0] : assetSymbol}
          assetLabel={kind === "supply" ? assetSymbol : undefined}
          borrowSymbol={supplyPairSymbols?.[1]}
          assetOptions={
            kind === "claim"
              ? claimOptionsForPage
              : lockAssetToPage
                ? undefined
                : kind === "borrow"
                  ? borrowAssetOptions
                  : kind === "repay"
                    ? repayAssetOptions
                    : kind === "supply"
                      ? supplyAssetOptions
                      : undefined
          }
          selectedAssetId={pickerSelectedTokenId}
          onAssetSelect={(id) => {
            if (kind === "repay") {
              const position =
                debtPositions.find((entry) => entry.id === id) ??
                debtPositions.find((entry) => entry.assetId === id && entry.marketId === marketId)
              if (!position) return
              setDebtPositionId(position.id)
              if (position.marketId) setMarketId(position.marketId)
              setAmount("")
              return
            }
            if (kind === "claim") {
              const claimItem = session.state.accounts[walletId]?.rewardPositions.find((entry) => entry.id === id)
              if (!claimItem) return
              setClaimPositionId(id)
              setMarketId(resolveClaimMarketId(claimItem.marketId))
              setAmount("")
              setStage("configure")
              return
            }
            if (kind === "supply") {
              selectSupplyMarket(id)
              return
            }
            const selection = resolveBorrowTokenSelection(session, id, selectMarketId)
            if (!selection) return
            chooseAsset(selection.assetId)
            setMarketId(selection.marketId)
            setAmount("")
          }}
          onPrimary={() => void handlePrimary()}
          onSecondary={handleBack}
          secondaryHref={canGoBackToSelect ? undefined : closeHref}
          canGoBack={canGoBackToSelect}
          isPending={isPending}
          outcome={outcome}
          hideAmountInput={kind === "claim" || kind === "remove" || Boolean(useWorkspaceFields)}
          amountPlacement={useWorkspaceFields ? "stacked" : "inline"}
          multiplier={kind === "remove" ? percent : undefined}
          onMultiplierChange={kind === "remove" ? setPercent : undefined}
          multiplierMin={kind === "remove" ? 0 : undefined}
          multiplierMax={kind === "remove" ? 100 : undefined}
          multiplierStep={kind === "remove" ? 1 : undefined}
          multiplierLabel={kind === "remove" ? "Share to remove" : undefined}
          multiplierValueSuffix={kind === "remove" ? "%" : undefined}
          showBalance={showActionMax}
          balanceLabel={
            repayDebtHint ? "Outstanding debt" : kind === "supply" ? "Balance" : borrowHintSettled ? "Available to borrow" : undefined
          }
          balanceValue={
            kind === "supply"
              ? formatActionUsd(Number(pledgeFillAmount(pledgeAvailableUsd6) || 0), { exact: true })
              : // The same figure in the same unit before and after an amount is typed.
                (repayDebtHint?.valueLabel ?? borrowHintSettled?.valueLabel)
          }
          onMax={showActionMax ? handleActionMax : undefined}
          // A pledge's figure is USD (it picks the whole LP position that covers it), never an LP unit count: the balance line states it in dollars, and the pill names the pool, which a "USD" pill hid.
          amountUnitLabel={kind === "remove" ? "%" : undefined}
          amountVariant={amountVariantUnderCollateral}
          belowAmountSlot={collateralBelow ? collateralContextBar : undefined}
          homeLayout={isHomeLayout}
          singlePrimaryCta={sidebar}
          claimSummary={kind === "claim"}
          assetPickerVariant={useDialogAssetPicker ? "dialog" : "menu"}
          pickerTokens={useDialogAssetPicker && !lockAssetToPage ? pickerTokens : undefined}
        />
      ) : null}
    </ActionPageShell>
  )
}
