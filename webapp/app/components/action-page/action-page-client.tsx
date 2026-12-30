"use client"

import { createContext, lazy, Suspense, useContext } from "react"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { isValidAction, normalizeActionKind } from "@/app/lib/action-system/contracts"
import { ActionNotFound } from "@/app/components/action-page/action-not-found"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { BorrowActionPageClient } from "@/app/components/action-page/borrow-action-page-client"
import { LendActionPageClient } from "@/app/components/action-page/lend-action-page-client"
import { RewardsActionPageClient } from "@/app/components/action-page/rewards-action-page-client"
import {
  ActionLoadingDebtSymbolContext,
  ActionLoadingSymbolsContext,
  ActionSessionLoading,
  LoopLoadingPanel,
} from "@/app/components/action-page/action-session-loading"
import { knownTokenSymbol, loopTokensOfId } from "@/app/components/action-page/link-tokens"
import { useTranslation } from "@/app/lib/i18n/use-translation"

type LoopLoading = { kind: "loop" | "deleverage" | "close"; closeHref: string; picker: boolean }
const LoopLoadingContext = createContext<LoopLoading | null>(null)

export function LoopActionLoading() {
  const { t } = useTranslation()
  const loading = useContext(LoopLoadingContext)
  if (!loading) return <ActionSessionLoading />
  const title = loading.kind === "loop" ? t("Leverage") : loading.kind === "deleverage" ? t("Deleverage") : t("Close position")
  return (
    <ActionPageShell
      title={title}
      closeHref={loading.closeHref}
      mode="page"
      flowHeaderStage={loading.picker ? "select" : "configure"}
    >
      <LoopLoadingPanel kind={loading.kind} page />
    </ActionPageShell>
  )
}

// The actions route is close to its bundle budget: Loop's client loads only on a Loop action.
const LoopActionPageClient = lazy(() =>
  import("@/app/components/action-page/loop-action-page-client").then((mod) => ({ default: mod.LoopActionPageClient })),
)

export function ActionPageClient({
  product,
  kind,
  closeHref,
  initialAssetId,
  initialMarketId,
  initialAmount,
  initialPositionId,
  initialDebtId,
  initialLeverage,
  embedded = false,
  onMarketChange,
}: {
  product: ActionProduct
  kind: ActionKind
  closeHref?: string
  initialAssetId?: string
  initialMarketId?: string
  initialAmount?: string
  initialPositionId?: string
  initialDebtId?: string
  initialLeverage?: string
  /** Inside another page (an Ask AI card): the action card alone, never the page's picker or its address (B1z13). */
  embedded?: boolean
  /** A Borrow form's pool, each time it changes. */
  onMarketChange?: (marketId: string) => void
}) {
  if (!isValidAction(product, kind)) {
    const fallbackHref =
      closeHref ??
      (product === "loop"
        ? "/leverage"
        : product === "lend"
        ? "/earn"
        : product === "borrow"
        ? "/borrow"
        : product === "rewards"
          ? "/portfolio"
          : "/")
    return <ActionNotFound closeHref={fallbackHref} />
  }

  const resolvedKind = normalizeActionKind(product, kind)

  if (product === "rewards") {
    return <RewardsActionPageClient closeHref={closeHref} />
  }

  if (product === "borrow") {
    return (
      <BorrowActionPageClient
        kind={resolvedKind as "borrow" | "repay" | "supply" | "remove" | "claim"}
        closeHref={closeHref}
        initialAssetId={initialAssetId}
        initialMarketId={initialMarketId}
        initialAmount={initialAmount}
        initialPositionId={initialPositionId}
        initialDebtId={initialDebtId}
        embedded={embedded}
        pledgeInPlace={embedded}
        onMarketChange={onMarketChange}
      />
    )
  }

  if (product === "loop") {
    const loopKind = resolvedKind as "loop" | "deleverage" | "close"
    const { pair, debt } = loopTokensOfId(initialMarketId ?? "")
    return (
      <LoopLoadingContext.Provider
        value={{ kind: loopKind, closeHref: closeHref ?? "/leverage", picker: !initialMarketId && !initialPositionId }}
      >
        <ActionLoadingSymbolsContext.Provider value={pair}>
          <ActionLoadingDebtSymbolContext.Provider value={debt ?? null}>
            <Suspense fallback={<LoopActionLoading />}>
              <LoopActionPageClient
                kind={loopKind}
                closeHref={closeHref ?? "/leverage"}
                initialMarketId={initialMarketId}
                initialPositionId={initialPositionId}
                initialLeverage={initialLeverage}
                initialAmount={initialAmount}
                embedded={embedded}
              />
            </Suspense>
          </ActionLoadingDebtSymbolContext.Provider>
        </ActionLoadingSymbolsContext.Provider>
      </LoopLoadingContext.Provider>
    )
  }

  const symbol = knownTokenSymbol((initialMarketId ?? initialAssetId ?? "").split(/[:-]/).at(-1) ?? "")
  return (
    <ActionLoadingSymbolsContext.Provider value={symbol ? [symbol] : null}>
      <LendActionPageClient
        kind={kind as "deposit" | "withdraw"}
        closeHref={closeHref ?? "/earn"}
        initialAssetId={initialAssetId}
        initialMarketId={initialMarketId}
        initialAmount={initialAmount}
        embedded={embedded}
      />
    </ActionLoadingSymbolsContext.Provider>
  )
}
