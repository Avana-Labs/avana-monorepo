"use client"

import { lazy, Suspense } from "react"
import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { PhoneActionPair, type PhoneAction } from "@/app/components/phone-action-pair"
import { actionPagePath } from "@/app/lib/action-system/contracts"
import { useOptionalAvanaSessions } from "@/app/lib/avana-session/avana-sessions-context"

export type ListPhoneBarPage = "borrow" | "loop"

export type ListPhoneBarModel = { main: PhoneAction & { href: string }; more: (PhoneAction & { href: string })[] }

/** What the wallet holds, as far as the list page's actions go. */
export type ListPhoneBarHoldings = {
  /** Collateral pledged in a Borrow account. */
  pledged: boolean
  /** LP in the wallet a borrow can pledge in the same step. */
  walletLp: boolean
  debt: boolean
  /** Fees ready to collect on a pledged LP. */
  fees: boolean
  /** An open leverage position. */
  leverage: boolean
}

export const NOTHING_HELD: ListPhoneBarHoldings = { pledged: false, walletLp: false, debt: false, fees: false, leverage: false }

/**
 * A list page's one phone bar, as Umbrella's: the product's first step as the main action, and in Manage only the
 * actions the wallet can take, as on Portfolio's bar. No market is named, so each action page opens on its picker and
 * closes back to the list.
 */
export function listPhoneBar(page: ListPhoneBarPage, held: ListPhoneBarHoldings = NOTHING_HELD): ListPhoneBarModel {
  if (page === "borrow") {
    const more: ListPhoneBarModel["more"] = []
    if (held.pledged || held.walletLp) more.push({ key: "borrow", label: "Borrow", href: actionPagePath("borrow", "borrow") })
    if (held.debt) more.push({ key: "repay", label: "Repay", href: actionPagePath("borrow", "repay") })
    if (held.pledged) more.push({ key: "remove", label: "Remove", href: actionPagePath("borrow", "remove") })
    if (held.pledged || held.fees) more.push({ key: "collect", label: "Collect", href: actionPagePath("borrow", "claim") })
    return { main: { key: "pledge", label: "Pledge", href: actionPagePath("borrow", "supply") }, more }
  }
  return {
    main: { key: "loop", label: "Leverage", href: actionPagePath("loop", "loop") },
    more: held.leverage
      ? [
          { key: "deleverage", label: "Deleverage", href: actionPagePath("loop", "deleverage") },
          { key: "close", label: "Close", href: actionPagePath("loop", "close") },
        ]
      : [],
  }
}

/** The wallet's positions are read in their own chunk, only where a session is mounted: a guest's list page never loads them. */
const HeldListPhoneBar = lazy(() => import("./list-phone-bar-holdings").then((mod) => ({ default: mod.HeldListPhoneBar })))

/** Phones and tablets (below lg), pinned at the bottom: the page's main action and Manage. */
export function ListPhoneBar({ page }: { page: ListPhoneBarPage }) {
  const sessions = useOptionalAvanaSessions()
  const empty = <ListPhoneBarView page={page} bar={listPhoneBar(page)} />
  if (!sessions) return empty
  return (
    <Suspense fallback={empty}>
      <HeldListPhoneBar page={page} />
    </Suspense>
  )
}

export function ListPhoneBarView({ page, bar }: { page: ListPhoneBarPage; bar: ListPhoneBarModel }) {
  return (
    <div className="lg:hidden" data-testid={`${page}-phone-bar`}>
      <MobileDetailActionBar className={bar.more.length > 0 ? "grid grid-cols-2 gap-3" : "grid grid-cols-1"}>
        <PhoneActionPair main={bar.main} more={bar.more} />
      </MobileDetailActionBar>
    </div>
  )
}
