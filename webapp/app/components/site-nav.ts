import type { LucideIcon } from "@/app/components/icons"
import { Layers3, Umbrella } from "@/app/components/icons"

type DesktopHeaderLink = {
  href: string
  label: string
  icon?: LucideIcon
}

// Labels are translated at the header callsite (header.tsx wraps them in t()).
export const PRIMARY_HEADER_LINK_COUNT = 4

export const personalDesktopHeaderLinks: DesktopHeaderLink[] = [
  { href: "/dashboard", label: "Home" },
  { href: "/lend", label: "Earn" },
  { href: "/borrow", label: "Borrow" },
  { href: "/swap", label: "Swap" },
  { href: "/liquidity-pools", label: "Liquidity Pools", icon: Layers3 },
  { href: "/umbrella", label: "Umbrella", icon: Umbrella },
]
