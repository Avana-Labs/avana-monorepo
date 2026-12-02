"use client"

import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { Header } from "@/app/components/header"
import { WrongNetworkBanner } from "@/app/components/wrong-network-banner"
import { DesktopFooter } from "@/app/components/site-chrome/desktop-footer"

export function ConditionalSiteChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  // Focused routes (Ask AI, swap, every action page) keep their own full-screen chrome on phones; on desktop they
  // sit under the site header and above the footer like every other page.
  const isActionRoute = pathname.startsWith("/actions/") || pathname === "/swap" || pathname === "/ask"

  return (
    <div
      className={
        isActionRoute ? "min-h-[100dvh] bg-background lg:flex lg:flex-col lg:pb-8" : "flex min-h-screen flex-col lg:pb-8"
      }
    >
      <Header desktopOnly={isActionRoute} />
      <WrongNetworkBanner />
      <div className={isActionRoute ? "min-h-[100dvh] lg:min-h-0 lg:flex-1" : "flex-1"}>{children}</div>
      {/* Desktop only, fixed: the wrapper's lg:pb-8 keeps the last row of every page above it. */}
      <DesktopFooter />
    </div>
  )
}
