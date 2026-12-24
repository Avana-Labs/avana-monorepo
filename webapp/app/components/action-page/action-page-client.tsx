"use client"

import { createContext, lazy, Suspense, useContext } from "react"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { isValidAction, normalizeActionKind } from "@/app/lib/action-system/contracts"
import { ActionNotFound } from "@/app/components/action-page/action-not-found"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { BorrowActionPageClient } from "@/app/components/action-page/borrow-action-page-client"
import { LendActionPageClient } from "@/app/components/action-page/lend-action-page-client"
import { RewardsActionPageClient } from "@/app/components/action-page/rewards-action-page-client"
import { ActionSessionLoading, LoopLoadingPanel } from "@/app/components/action-page/action-session-loading"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** The Loop page being loaded, so its placeholder is drawn in the page's own frame. */
type LoopLoading = { kind: "loop" | "deleverage" | "close"; closeHref: string; picker: boolean }
const LoopLoadingContext = createContext<LoopLoading | null>(null)

/**
 * The Loop page while its client loads: the page's own shell, title and "Collateral" card with its button, as the
 * loaded page draws its loading state. A bare "Amount / Continue" box filled the screen for ~3 s first (SQ21).
 */
export function LoopActionLoading() {
  const { t } = useTranslation()
  const loading = useContext(LoopLoadingContext)
  if (!loading) return <ActionSessionLoading />
  const title = loading.kind === "loop" ? t("Loop") : loading.kind === "deleverage" ? t("Deleverage") : t("Close position")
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
// React.lazy, not next/dynamic, which preloads files the page never runs (`product-runtime-providers.tsx`).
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
}) {
  if (!isValidAction(product, kind)) {
    const fallbackHref =
      closeHref ??
      (product === "lend" || product === "borrow" || product === "loop"
        ? `/${product}`
        : product === "rewards"
          ? "/portfolio"
          : "/")
    return <ActionNotFound closeHref={fallbackHref} />
  }

  const resolvedKind = normalizeActionKind(product, kind)

  if (product === "rewards") {
    return <RewardsActionPageClient closeHref={closeHref} />
  }

  // A full-page action is the action alone (C16, Josue 3 Dec 2026): no tab row and no Swap tab. Swap stays a tab of
  // the detail pages' panels only.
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
      />
    )
  }

  if (product === "loop") {
    const loopKind = resolvedKind as "loop" | "deleverage" | "close"
    return (
      <LoopLoadingContext.Provider
        value={{ kind: loopKind, closeHref: closeHref ?? "/loop", picker: !initialMarketId && !initialPositionId }}
      >
        <Suspense fallback={<LoopActionLoading />}>
          <LoopActionPageClient
            kind={loopKind}
            closeHref={closeHref ?? "/loop"}
            initialMarketId={initialMarketId}
            initialPositionId={initialPositionId}
            initialLeverage={initialLeverage}
            initialAmount={initialAmount}
            embedded={embedded}
          />
        </Suspense>
      </LoopLoadingContext.Provider>
    )
  }

  return (
    <LendActionPageClient
      kind={kind as "deposit" | "withdraw"}
      closeHref={closeHref ?? "/earn"}
      initialAssetId={initialAssetId}
      initialMarketId={initialMarketId}
      initialAmount={initialAmount}
      embedded={embedded}
    />
  )
}
