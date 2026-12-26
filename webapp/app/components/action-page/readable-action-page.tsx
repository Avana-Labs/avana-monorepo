"use client"

import { useEffect, useRef, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { ActionPageClient } from "@/app/components/action-page/action-page-client"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import { actionLinkState, keepActionLinkState, readableOldActionHref, type ActionLinkState } from "@/app/lib/action-system/action-links"

const noSubscribe = () => () => {}

/**
 * An action page at its readable address. The server opens it on the address's pool; the link it was opened by (or,
 * after a reload, the one kept in this tab) names the exact band, position or debt and the page it came from.
 */
export function ReadableActionPage({
  product,
  kind,
  href,
  moves,
  initialMarketId,
  initialAssetId,
  initialAmount,
  initialLeverage,
}: {
  product: ActionProduct
  kind: ActionKind
  href: string
  /** A frozen band's market → its pool's active band, for an action a frozen band refuses. */
  moves: Readonly<Record<string, string>>
  initialMarketId?: string
  initialAssetId?: string
  initialAmount?: string
  initialLeverage?: string
}) {
  // Read once per visit: links on the page itself may write this address again.
  const read = useRef<{ href: string; state: ActionLinkState | null } | null>(null)
  const state = useSyncExternalStore(
    noSubscribe,
    () => {
      if (read.current?.href !== href) read.current = { href, state: actionLinkState(href) }
      return read.current.state
    },
    () => null,
  )
  useEffect(() => {
    if (state) keepActionLinkState(href, state)
  }, [href, state])
  // A page drawn by the server opens once more on its link's ids; after that a new address only changes the ids, as before.
  const linked = useRef(false)
  if (state) linked.current = true
  const market = state?.market ? (moves[state.market] ?? state.market) : initialMarketId
  const props = {
    initialMarketId: market,
    initialAssetId: state ? (state.asset ?? (state.market ? undefined : initialAssetId)) : initialAssetId,
    initialPositionId: state?.position,
    initialDebtId: state?.debt,
  }
  return (
    <ActionPageClient
      key={linked.current ? "link" : "address"}
      product={product}
      kind={kind}
      closeHref={resolveActionCloseHref(product, state?.return)}
      initialAmount={initialAmount}
      initialLeverage={initialLeverage}
      {...props}
    />
  )
}

/** An old action link (`/actions/repay?market=…&debt=…`) opens today's address in its place. */
export function OldActionLinkRedirect({ product, kind, query }: { product: ActionProduct; kind: ActionKind; query: Record<string, string> }) {
  const router = useRouter()
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    router.replace(readableOldActionHref(product, kind, new URLSearchParams(query)))
  }, [kind, product, query, router])
  return <main aria-busy="true" data-testid="action-link-moving" className="min-h-[calc(100dvh-12rem)] bg-background" />
}
