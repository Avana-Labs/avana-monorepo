"use client"

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { ActionPageClient } from "@/app/components/action-page/action-page-client"
import { ActionPageShell } from "@/app/components/action-page/action-page-shell"
import { ActionLoadingPanel, LoopLoadingPanel } from "@/app/components/action-page/action-session-loading"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { getActionDescriptor, resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import {
  actionLinkKey,
  actionLinkScope,
  actionLinkState,
  keepActionLinkState,
  readableOldActionHref,
  subscribeActionLinkScope,
  todayActionHref,
  type ActionLinkState,
} from "@/app/lib/action-system/action-links"
import { readActionAddress } from "@/app/lib/action-system/action-words"
import { addressNetworkOfMode } from "@/app/lib/market-address/book"
import { currentNetworkMode } from "@/app/lib/network-mode/client"

/** The words that act on one of the wallet's positions: their address may name a position the pool's default is not. */
const POSITION_WORDS: ReadonlySet<string> = new Set(["repay", "remove", "collect", "increase", "deleverage", "close"])
/** A form's pool choice is kept with its link only where the link names no position or debt. */
const POOL_CHOICE_KINDS: ReadonlySet<ActionKind> = new Set(["supply", "borrow"])

/**
 * An action page at its readable address. The server opens it on the address's pool; the link it was opened by (or,
 * after a reload, the one kept in this tab) names the exact band, position or debt and the page it came from.
 */
export function ReadableActionPage({
  product,
  kind,
  href,
  moves,
  bandNamed = false,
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
  /** The address names one of its pool's bands (`initialMarketId`), not a position. */
  bandNamed?: boolean
  initialMarketId?: string
  initialAssetId?: string
  initialAmount?: string
  initialLeverage?: string
}) {
  // Read once per visit and wallet, again after a wallet or network change: links on the page itself may write this
  // address again. Undefined: not read yet (the server's frame and hydration).
  const read = useRef<{ key: string; state: ActionLinkState | null } | null>(null)
  const state = useSyncExternalStore<ActionLinkState | null | undefined>(
    subscribeActionLinkScope,
    () => {
      const key = `${actionLinkScope() ?? ""}|${href}`
      if (read.current?.key !== key) read.current = { key, state: actionLinkState(href) }
      return read.current.state
    },
    () => undefined,
  )
  useEffect(() => {
    if (state) keepActionLinkState(href, state)
  }, [href, state])
  // Another pool picked in a form its link opened on one is the pool a reload opens, kept under the address the form
  // wrote for it (the page's own while the form writes none).
  const choosePool = useCallback(
    (marketId: string) => {
      const shown = `${window.location.pathname}${window.location.search}`
      const at = readActionAddress(shown) ? shown : href
      const kept = actionLinkState(at)
      if (kept?.market === marketId) return
      if (actionLinkKey(at) === actionLinkKey(href) && marketId === (state?.market ?? initialMarketId)) return
      keepActionLinkState(at, { ...state, ...kept, market: marketId })
    },
    [href, initialMarketId, state],
  )
  // A page drawn by the server opens once more on its link's ids; after that a new address only changes the ids, as before.
  const linked = useRef(false)
  if (state) linked.current = true
  const address = readActionAddress(href)
  // An address that may name one position waits for its link to be read, never drawing the pool's default first: the
  // action's form at rest, as the page draws it while its data loads.
  if (state === undefined && (address?.position || address?.range || POSITION_WORDS.has(address?.word ?? ""))) {
    return <ActionLinkReading product={product} kind={kind} closeHref={resolveActionCloseHref(product, undefined)} />
  }
  // A position this tab linked to (`position=2`), or a band the pool no longer lists: opened without that link (a new
  // tab), the page asks which one rather than opening the first under another's address.
  const unnamed = !state && (Boolean(address?.position) || (Boolean(address?.range) && !bandNamed))
  const market = state?.market ? (moves[state.market] ?? state.market) : unnamed ? undefined : initialMarketId
  const props = {
    initialMarketId: market,
    initialAssetId: state ? (state.asset ?? (state.market ? undefined : initialAssetId)) : unnamed ? undefined : initialAssetId,
    initialPositionId: state?.position,
    initialDebtId: state?.debt,
  }
  return (
    <ActionPageClient
      // A wallet switch that leaves the address naming another position (or none) opens the form again on it.
      key={`${linked.current ? "link" : "address"}:${state?.position ?? state?.debt ?? ""}`}
      product={product}
      kind={kind}
      closeHref={resolveActionCloseHref(product, state?.return)}
      initialAmount={initialAmount}
      initialLeverage={initialLeverage}
      {...(product === "borrow" && POOL_CHOICE_KINDS.has(kind) && !state?.position && !state?.debt ? { onMarketChange: choosePool } : {})}
      {...props}
    />
  )
}

function ActionLinkReading({ product, kind, closeHref }: { product: ActionProduct; kind: ActionKind; closeHref: string }) {
  const descriptor = getActionDescriptor(product, kind)
  return (
    <div aria-busy="true" data-testid="action-link-reading">
      <ActionPageShell title={descriptor.title} closeHref={closeHref} mode="page" flowHeaderStage="configure">
        {product === "loop" ? (
          <LoopLoadingPanel kind={kind === "deleverage" || kind === "close" ? kind : "loop"} page />
        ) : (
          <ActionLoadingPanel label={descriptor.primaryVerb} page />
        )}
      </ActionPageShell>
    </div>
  )
}

/** An older short action address (`/borrow/gho-usdc-0.01/repay/3`) opens today's in its place, with what its link carried. */
export function ShortActionLinkRedirect({ href }: { href: string }) {
  const router = useRouter()
  const sent = useRef(false)
  useEffect(() => {
    if (sent.current) return
    sent.current = true
    const next = todayActionHref(href, addressNetworkOfMode(currentNetworkMode()) ?? "sepolia")
    router.replace(next ?? resolveActionCloseHref(readActionAddress(href)?.product ?? "borrow", undefined))
  }, [href, router])
  return <main aria-busy="true" data-testid="action-link-moving" className="min-h-[calc(100dvh-12rem)] bg-background" />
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
