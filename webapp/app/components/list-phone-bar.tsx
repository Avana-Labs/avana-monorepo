"use client"

import { MobileDetailActionBar } from "@/app/components/detail-page-primitives"
import { PhoneActionPair, type PhoneAction } from "@/app/components/phone-action-pair"
import { actionPagePath } from "@/app/lib/action-system/contracts"

export type ListPhoneBarPage = "borrow" | "loop"

export type ListPhoneBarModel = { main: PhoneAction & { href: string }; more: (PhoneAction & { href: string })[] }

/**
 * A list page's one phone bar, as Umbrella's: the product's first step as the main action, every other action in
 * Manage. No market is named, so each action page opens on its picker and closes back to the list.
 */
export function listPhoneBar(page: ListPhoneBarPage): ListPhoneBarModel {
  if (page === "borrow") {
    return {
      main: { key: "pledge", label: "Pledge", href: actionPagePath("borrow", "supply") },
      more: [
        { key: "borrow", label: "Borrow", href: actionPagePath("borrow", "borrow") },
        { key: "repay", label: "Repay", href: actionPagePath("borrow", "repay") },
        { key: "remove", label: "Remove", href: actionPagePath("borrow", "remove") },
        { key: "collect", label: "Collect", href: actionPagePath("borrow", "claim") },
      ],
    }
  }
  return {
    main: { key: "loop", label: "Leverage", href: actionPagePath("loop", "loop") },
    more: [
      { key: "deleverage", label: "Deleverage", href: actionPagePath("loop", "deleverage") },
      { key: "close", label: "Close", href: actionPagePath("loop", "close") },
    ],
  }
}

/** Phones only, pinned at the bottom: the page's main action and Manage. */
export function ListPhoneBar({ page }: { page: ListPhoneBarPage }) {
  const bar = listPhoneBar(page)
  return (
    <div className="md:hidden" data-testid={`${page}-phone-bar`}>
      <MobileDetailActionBar className="grid grid-cols-2 gap-3">
        <PhoneActionPair main={bar.main} more={bar.more} />
      </MobileDetailActionBar>
    </div>
  )
}
