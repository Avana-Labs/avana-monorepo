"use client"

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { ActionPageClient } from "@/app/components/action-page/action-page-client"
import type { ActionKind, ActionProduct } from "@/app/lib/action-system/contracts"
import { resolveActionCloseHref } from "@/app/lib/action-system/contracts"
import {
  actionLinkScope,
  actionLinkState,
  keepActionLinkState,
  readableOldActionHref,
  type ActionLinkState,
} from "@/app/lib/action-system/action-links"
import { readActionAddress } from "@/app/lib/action-system/action-words"

const noSubscribe = () => () => {}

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
  // Read once per visit and wallet: links on the page itself may write this address again. Undefined: not read yet
  // (the server's frame and hydration).
  const read = useRef<{ key: string; state: ActionLinkState | null } | null>(null)
  const state = useSyncExternalStore<ActionLinkState | null | undefined>(
    noSubscribe,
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
  // Another pool picked in a form its link opened on one is the pool a reload opens.
  const choosePool = useCallback(
    (marketId: string) => {
      const opened = state?.market ?? initialMarketId
      if (opened && marketId !== opened) keepActionLinkState(href, { ...state, market: marketId })
    },
    [href, initialMarketId, state],
  )
  // A page drawn by the server opens once more on its link's ids; after that a new address only changes the ids, as before.
  const linked = useRef(false)
  if (state) linked.current = true
  const address = readActionAddress(href)
  // An address that may name one position waits for its link to be read, never drawing the pool's default first.
  if (state === undefined && (address?.ordinal || POSITION_WORDS.has(address?.word ?? ""))) {
    return <div aria-busy="true" data-testid="action-link-reading" className="min-h-[calc(100dvh-12rem)]" />
  }
  // An ordinal names a position this tab linked to: opened without that link (a new tab), the page asks which one
  // rather than opening the first under another's address.
  const unnamed = !state && Boolean(address?.ordinal)
  const market = state?.market ? (moves[state.market] ?? state.market) : unnamed ? undefined : initialMarketId
  const props = {
    initialMarketId: market,
    initialAssetId: state ? (state.asset ?? (state.market ? undefined : initialAssetId)) : unnamed ? undefined : initialAssetId,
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
      {...(product === "borrow" && POOL_CHOICE_KINDS.has(kind) && !state?.position && !state?.debt ? { onMarketChange: choosePool } : {})}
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
