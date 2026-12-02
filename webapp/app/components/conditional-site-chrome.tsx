"use client"

import { usePathname } from "next/navigation"
import type { ReactNode } from "react"
import { Header } from "@/app/components/header"
import { WrongNetworkBanner } from "@/app/components/wrong-network-banner"
import { DesktopFooter } from "@/app/components/site-chrome/desktop-footer"

function ConditionalSiteHeader() {
  return <Header />
}

export function ConditionalSiteChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  // Focused, full-screen routes render their own chrome and suppress the site header and footer.
  const isActionRoute = pathname.startsWith("/actions/") || pathname === "/swap" || pathname === "/ask"

  return (
    <div className={isActionRoute ? "min-h-[100dvh] bg-background" : "flex min-h-screen flex-col lg:pb-8"}>
      {!isActionRoute ? <ConditionalSiteHeader /> : null}
      <WrongNetworkBanner />
      <div className={isActionRoute ? "min-h-[100dvh]" : "flex-1"}>{children}</div>
      {/* Desktop only, fixed: the wrapper's lg:pb-8 keeps the last row of every page above it. */}
      {!isActionRoute ? <DesktopFooter /> : null}
    </div>
  )
}
