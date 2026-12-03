import { actionPagePath } from "@/app/lib/action-system/contracts"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"

export type HeaderAction = {
  /** Translated at the call site. */
  label: string
  /** ActionIcon's name for the card's icon. */
  icon: string
  /** The action's existing flow: its /actions page (which asks for the asset when none is given) or its product page. */
  href: string
}

/**
 * The wallet panel's Quick actions (H16): nine cards, three across, in this order. Each opens a flow that already
 * exists, with the link the header's retired Quick actions panel gave it (M20): Loop opens a new loop, Pledge LP is
 * Borrow's collateral supply, Stake opens /umbrella on its Stake tab, and Rewards opens the Rewards page.
 */
export const QUICK_ACTIONS: readonly HeaderAction[] = [
  { label: "Deposit", icon: "deposit", href: actionPagePath("lend", "deposit") },
  { label: "Withdraw", icon: "withdraw", href: actionPagePath("lend", "withdraw") },
  { label: "Borrow", icon: "borrow", href: actionPagePath("borrow", "borrow") },
  { label: "Repay", icon: "repay", href: actionPagePath("borrow", "repay") },
  { label: "Loop", icon: "loop", href: actionPagePath("loop", "loop") },
  { label: "Swap", icon: "swap", href: "/swap" },
  { label: "Pledge LP", icon: "pledge", href: actionPagePath("borrow", "supply") },
  { label: "Stake", icon: "stake", href: umbrellaTabPath("stake") },
  { label: "Rewards", icon: "claim", href: "/rewards" },
]
