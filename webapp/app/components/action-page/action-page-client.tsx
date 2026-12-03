"use client"

import type { ReactNode } from "react"
import dynamic from "next/dynamic"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { getActionDescriptor, isValidAction, normalizeActionKind } from "@/app/lib/action-system/contracts"
import { ActionNotFound } from "@/app/components/action-page/action-not-found"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionPageTabsProvider, useActionPageTabs } from "@/app/components/action-page/action-page-tabs"
import { BorrowActionPageClient } from "@/app/components/action-page/borrow-action-page-client"
import { LazySidebarSwapAction } from "@/app/components/action-page/lazy-sidebar-swap-action"
import { LendActionPageClient } from "@/app/components/action-page/lend-action-page-client"
import { RewardsActionPageClient } from "@/app/components/action-page/rewards-action-page-client"
import { ActionSessionLoading } from "@/app/components/action-page/action-session-loading"

// The actions route is close to its bundle budget: Loop's client loads only on a Loop action.
const LoopActionPageClient = dynamic(
  () => import("@/app/components/action-page/loop-action-page-client").then((mod) => mod.LoopActionPageClient),
  { loading: () => <ActionSessionLoading /> },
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
}) {
  if (!isValidAction(product, kind)) {
    const fallbackHref =
      closeHref ??
      (product === "lend" || product === "borrow" || product === "loop"
        ? `/${product}`
        : product === "rewards"
          ? "/dashboard"
          : "/")
    return <ActionNotFound closeHref={fallbackHref} />
  }

  const resolvedKind = normalizeActionKind(product, kind)

  if (product === "rewards") {
    return <RewardsActionPageClient closeHref={closeHref} />
  }

  const descriptor = getActionDescriptor(product, resolvedKind)
  const returnHref = closeHref ?? `/${product}`

  // Lend, Borrow and Loop cards have the detail panels' tab row: the action, then Swap (empty-states spec, decision 9).
  return (
    <ActionPageTabsProvider actionLabel={descriptor.title}>
      <ActionOrSwap title={descriptor.title} returnHref={returnHref}>
        {product === "borrow" ? (
          <BorrowActionPageClient
            kind={resolvedKind as "borrow" | "repay" | "supply" | "remove" | "claim"}
            closeHref={closeHref}
            initialAssetId={initialAssetId}
            initialMarketId={initialMarketId}
            initialAmount={initialAmount}
            initialPositionId={initialPositionId}
            initialDebtId={initialDebtId}
          />
        ) : product === "loop" ? (
          <LoopActionPageClient
            kind={resolvedKind as "loop" | "deleverage" | "close"}
            closeHref={closeHref ?? "/loop"}
            initialMarketId={initialMarketId}
            initialPositionId={initialPositionId}
            initialLeverage={initialLeverage}
          />
        ) : (
          <LendActionPageClient
            kind={kind as "deposit" | "withdraw"}
            closeHref={closeHref ?? "/lend"}
            initialAssetId={initialAssetId}
            initialMarketId={initialMarketId}
            initialAmount={initialAmount}
          />
        )}
      </ActionOrSwap>
    </ActionPageTabsProvider>
  )
}

/** The card the tab row shows: the action, or the Swap form prefilled with the tokens the action shows. */
function ActionOrSwap({ title, returnHref, children }: { title: string; returnHref: string; children: ReactNode }) {
  const tabs = useActionPageTabs()
  if (tabs?.tab !== "swap") return <>{children}</>
  return (
    <ActionPageShell mode="page" title={title} closeHref={returnHref}>
      <LazySidebarSwapAction symbols={tabs.symbols} returnHref={returnHref} />
    </ActionPageShell>
  )
}
