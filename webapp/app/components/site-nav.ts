import type { LucideIcon } from "@/app/components/icons"
import { DashboardSquareAdd, Umbrella } from "@/app/components/icons"

type DesktopHeaderLink = {
  href: string
  label: string
  icon?: LucideIcon
}

// Labels are translated at the header callsite (header.tsx wraps them in t()).
export const PRIMARY_HEADER_LINK_COUNT = 4

export const personalDesktopHeaderLinks: DesktopHeaderLink[] = [
  { href: "/", label: "Swap" },
  { href: "/lend", label: "Earn" },
  { href: "/borrow", label: "Borrow" },
  { href: "/loop", label: "Loop" },
  { href: "/dashboard", label: "Dashboard", icon: DashboardSquareAdd },
  { href: "/umbrella", label: "Umbrella", icon: Umbrella },
]

export const mobileHeaderLinks: DesktopHeaderLink[] = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/lend", label: "Earn" },
  { href: "/borrow", label: "Borrow" },
  { href: "/swap", label: "Swap" },
  { href: "/umbrella", label: "Umbrella", icon: Umbrella },
]
