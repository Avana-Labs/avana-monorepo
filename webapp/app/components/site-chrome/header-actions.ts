import { actionPagePath } from "@/app/lib/action-system/contracts"
import { umbrellaTabPath } from "@/app/lib/umbrella/tab-param"
import { SWAP_HREF } from "@/app/lib/action-system/swap-address"

export type HeaderAction = {
  label: string
  icon: string
  href: string
}

export const QUICK_ACTIONS: readonly HeaderAction[] = [
  { label: "Deposit", icon: "deposit", href: actionPagePath("lend", "deposit") },
  { label: "Withdraw", icon: "withdraw", href: actionPagePath("lend", "withdraw") },
  { label: "Borrow", icon: "borrow", href: actionPagePath("borrow", "borrow") },
  { label: "Repay", icon: "repay", href: actionPagePath("borrow", "repay") },
  { label: "Leverage", icon: "loop", href: actionPagePath("loop", "loop") },
  { label: "Swap", icon: "swap", href: SWAP_HREF },
  { label: "Pledge LP", icon: "pledge", href: actionPagePath("borrow", "supply") },
  { label: "Stake", icon: "stake", href: umbrellaTabPath("stake") },
  { label: "Rewards", icon: "claim", href: "/rewards" },
]
