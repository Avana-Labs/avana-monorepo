"use client"

import dynamic from "next/dynamic"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { isValidAction, normalizeActionKind } from "@/app/lib/action-system/contracts"
import { ActionNotFound } from "@/app/components/action-page/action-not-found"
import { BorrowActionPageClient } from "@/app/components/action-page/borrow-action-page-client"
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
      />
    )
  }

  if (product === "loop") {
    return (
      <LoopActionPageClient
        kind={resolvedKind as "loop" | "deleverage" | "close"}
        closeHref={closeHref ?? "/loop"}
        initialMarketId={initialMarketId}
        initialPositionId={initialPositionId}
        initialLeverage={initialLeverage}
      />
    )
  }

  return (
    <LendActionPageClient
      kind={kind as "deposit" | "withdraw"}
      closeHref={closeHref ?? "/lend"}
      initialAssetId={initialAssetId}
      initialMarketId={initialMarketId}
      initialAmount={initialAmount}
    />
  )
}
