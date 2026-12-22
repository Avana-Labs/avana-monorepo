"use client"

import { useMemo } from "react"
import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { PhoneActionPair } from "@/app/components/phone-action-pair"
import { Skeleton } from "@/components/ui/skeleton"
import type { DashboardLoopRow } from "@/app/dashboard/loop-collateral-table"
import type { BorrowSpokeGroup } from "./borrow-groups"
import { portfolioPhoneBar, type PhoneBarInput, type PortfolioTabId } from "./phone-bar-model"

/** What the bar reads of the wallet: its accounts, loops and deposits, and what it could still pledge, loop or deposit. */
export type PortfolioPhoneBarProps = {
  tab: PortfolioTabId
  borrowGroups: readonly BorrowSpokeGroup[]
  /** The markets of the wallet's unpledged LPs. */
  pledgeable: readonly string[]
  loops: readonly DashboardLoopRow[]
  /** The markets the wallet can open a loop in. */
  loopable: readonly string[]
  /** The Lend markets the wallet has a deposit in. */
  deposits: readonly string[]
  /** The Lend markets a wallet token can be deposited in. */
  depositable: readonly string[]
  /**
   * The wallet is still loading and will most likely bring a second action (the Sandbox's starter wallet always does):
   * the bar keeps that button's place until it lands. The first paint's one full-width button halved when the second
   * came in, and its icon and label jumped to the left.
   */
  holdSecond?: boolean
}

/**
 * The Portfolio's one phone bar: the detail pages' own pinned bar (MobileDetailActionBar) and two buttons
 * (PhoneActionPair), for the open tab. Below md only, where the tabs draw their phone lists, whose rows carry no button.
 */
export function PortfolioPhoneBar({
  tab,
  borrowGroups,
  pledgeable,
  loops,
  loopable,
  deposits,
  depositable,
  holdSecond = false,
}: PortfolioPhoneBarProps) {
  const input = useMemo<PhoneBarInput>(
    () => ({
      accounts: borrowGroups.flatMap((group) =>
        group.accounts.map((block) => {
          const debt = block.debts.find((row) => row.borrowedUsd > 0)
          return {
            marketId: block.accountId,
            ...(debt ? { debt: { marketId: debt.pool.id, ...(debt.id ? { debtId: debt.id } : {}) } } : {}),
          }
        }),
      ),
      pledgeable,
      loops: loops.map((row) => ({ marketId: row.market.id, positionId: row.position.id })),
      loopable,
      deposits,
      depositable,
    }),
    [borrowGroups, depositable, deposits, loopable, loops, pledgeable],
  )
  const bar = portfolioPhoneBar(tab, input)
  const placeholder = holdSecond && bar.more.length === 0
  return (
    <div className="md:hidden" data-testid="portfolio2-phone-bar">
      {/* Keyed by tab: a Manage sheet left open never follows the visitor to another tab. */}
      <MobileDetailActionBar
        key={tab}
        className={bar.more.length > 0 || placeholder ? "grid grid-cols-2 gap-3" : "grid grid-cols-1"}
      >
        <PhoneActionPair main={bar.main} more={bar.more} />
        {/* The second button's own box (the 48px CTA, its corners). */}
        {placeholder ? <Skeleton data-testid="portfolio2-phone-bar-pending" className="h-12 rounded-radius-xl" /> : null}
      </MobileDetailActionBar>
    </div>
  )
}

/** The room the pinned bar takes at the page's end, so it never covers the last row. */
export function PortfolioPhoneBarSpace() {
  return <div aria-hidden className="h-[calc(4.5rem+env(safe-area-inset-bottom))] md:hidden" />
}
