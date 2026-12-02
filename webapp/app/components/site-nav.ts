import type { LucideIcon } from "@/app/components/icons"
import { Umbrella } from "@/app/components/icons"

type MobileHeaderLink = {
  href: string
  label: string
  icon?: LucideIcon
}

// Labels are translated at the call site. The desktop header's menu is in site-chrome/site-links.ts.
export const mobileHeaderLinks: MobileHeaderLink[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/lend", label: "Earn" },
  { href: "/borrow", label: "Borrow" },
  { href: "/swap", label: "Swap" },
  { href: "/umbrella", label: "Umbrella", icon: Umbrella },
  { href: "/rewards", label: "Rewards" },
]
