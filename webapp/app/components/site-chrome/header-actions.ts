import { actionPagePath } from "@/app/lib/action-system/contracts"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"

export type HeaderAction = {
  /** Translated at the call site. */
  label: string
  /** ActionIcon's name for the row's icon. */
  icon: string
  /** The action's existing flow: its /actions page (which asks for the asset when none is given) or its product page. */
  href: string
}

export type HeaderActionGroup = {
  /** The product, translated at the call site like the header's menu. */
  label: string
  actions: readonly HeaderAction[]
}

const DEPOSIT: HeaderAction = { label: "Deposit", icon: "deposit", href: actionPagePath("lend", "deposit") }
const BORROW: HeaderAction = { label: "Borrow", icon: "borrow", href: actionPagePath("borrow", "borrow") }

/** Deposit and Borrow, which lead the Earn and Borrow groups below. The account panel reads Deposit's link here. */
export const HEADER_ACTION_TILES: readonly HeaderAction[] = [DEPOSIT, BORROW]

/**
 * Every Quick action, by product (M20): Earn, Borrow, Loop, Trade, Umbrella, then Rewards. The desktop panel and the
 * phone menu both render this one list, each group under its label. Every entry opens a flow that already exists;
 * Umbrella's open /umbrella on their sidebar tab (`?tab=`).
 */
export const HEADER_ACTION_GROUPS: readonly HeaderActionGroup[] = [
  {
    label: "Earn",
    actions: [DEPOSIT, { label: "Withdraw", icon: "withdraw", href: actionPagePath("lend", "withdraw") }],
  },
  {
    label: "Borrow",
    actions: [
      BORROW,
      { label: "Pledge LP", icon: "pledge", href: actionPagePath("borrow", "supply") },
      { label: "Remove collateral", icon: "remove", href: actionPagePath("borrow", "remove") },
      { label: "Repay", icon: "repay", href: actionPagePath("borrow", "repay") },
      { label: "Collect fees", icon: "collect fees", href: actionPagePath("borrow", "claim") },
    ],
  },
  {
    label: "Loop",
    actions: [
      { label: "Open loop", icon: "loop", href: actionPagePath("loop", "loop") },
      { label: "Deleverage", icon: "deleverage", href: actionPagePath("loop", "deleverage") },
      { label: "Close loop", icon: "close", href: actionPagePath("loop", "close") },
    ],
  },
  { label: "Trade", actions: [{ label: "Swap", icon: "swap", href: "/swap" }] },
  {
    label: "Umbrella",
    actions: [
      { label: "Stake", icon: "stake", href: umbrellaTabPath("stake") },
      { label: "Cooldown", icon: "cooldown", href: umbrellaTabPath("cooldown") },
      { label: "Unstake", icon: "unstake", href: umbrellaTabPath("unstake") },
      { label: "Claim rewards", icon: "claim", href: umbrellaTabPath("claim") },
    ],
  },
  { label: "Rewards", actions: [{ label: "Redeem points", icon: "claim", href: actionPagePath("rewards", "claim") }] },
]
