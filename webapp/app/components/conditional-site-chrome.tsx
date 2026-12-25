"use client"

import dynamic from "next/dynamic"
import { usePathname } from "next/navigation"
import { useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { Header } from "@/app/components/header"
import { WrongNetworkBanner } from "@/app/components/wrong-network-banner"
import { NetworkSwitchBanner } from "@/app/components/network-mode/network-switch-banner"
import { NetworkNoticeSlot, PageNoticeStrip } from "@/app/components/network-mode/network-notice"
import { NetworkNotConnected, routeNeedsDeployment } from "@/app/components/network-mode/network-not-connected"
import { CompactFooter, DesktopFooter } from "@/app/components/site-chrome/desktop-footer"
// Out of first-load JS too: it reads the wallet's digest and paints only when a position is close to liquidation.
const CriticalMomentBanner = dynamic(
  () => import("@/app/components/site-chrome/critical-moment-banner").then((mod) => mod.CriticalMomentBanner),
  { ssr: false },
)

// Out of every page's first-load JS: it paints nothing on first load (it follows a grant a click starts), so it loads
// after hydration.
const TestnetFundingNotice = dynamic(
  () => import("@/app/components/onboarding/testnet-funding-toast").then((mod) => mod.TestnetFundingNotice),
  { ssr: false },
)
import {
  useNetworkMode,
  useNetworkModeGeneration,
  useNetworkSwitch,
  useUnconnectedNetworkMode,
} from "@/app/lib/network-mode/client"
import { useOnboardingSwitchHold } from "@/app/lib/network-mode/onboarding-after-switch"

/**
 * Key of the page's client tree: the network mode (and Retry's generation). A switch that lands
 * mounts the tree again, so Convex clients and subscriptions, product sessions, the Sandbox
 * session providers and unsubmitted reviews all start fresh for the new mode. The header stays.
 */
export function useNetworkModeTreeKey(): string {
  const mode = useNetworkMode()
  const generation = useNetworkModeGeneration()
  return mode ? `${mode}:${generation}` : "app"
}

export function ConditionalSiteChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  const { t } = useTranslation()
  const contentRef = useRef<HTMLDivElement>(null)
  // Focused routes (Ask AI, swap, every action page) keep their own full-screen chrome on phones; on desktop they
  // sit under the site header and above the footer like every other page.
  const isActionRoute = pathname.startsWith("/actions/") || pathname === "/swap" || pathname === "/ask"
  // SW5: Ask AI fills the window exactly on desktop, so its thread list ends above the footer whether or not a
  // network notice sits under the header (a fixed 100dvh − 80px ran the list's footer card under the footer).
  const fillsWindow = pathname === "/ask"
  const treeKey = useNetworkModeTreeKey()
  // While a switch loads, the old mode's page dims in place (no layout change); the new one fades in when it lands.
  // A slow switch keeps the old page dimmed too: at full strength under the new mode's banner it read as the new mode's.
  const switchPhase = useNetworkSwitch()?.phase
  const switching = switchPhase === "loading" || switchPhase === "slow"
  // A guest's switch to a chain mode opens its onboarding page: the new mode's page is not painted on the way there.
  const onboardingHold = useOnboardingSwitchHold()
  // The page's first tree paints as served; a tree mounted by a switch fades in.
  const [firstTreeKey] = useState(treeKey)
  // A chain mode whose deployment data this build lacks shows one "coming soon" panel instead of empty pages and 404s.
  const unconnected = useUnconnectedNetworkMode()

  return (
    <div
      className={cn(
        isActionRoute ? "min-h-[100dvh] bg-background lg:flex lg:flex-col lg:pb-8" : "flex min-h-screen flex-col lg:pb-8",
        fillsWindow && "lg:h-[100dvh]",
      )}
    >
      {/* The first Tab stop, seen only while it has the focus: past the header's dozen links, to the page. */}
      <a
        href="#page-content"
        onClick={(event) => {
          // The focus alone moves: a hash in the address would keep the next page from opening at its top.
          event.preventDefault()
          const content = contentRef.current
          if (!content) return
          // Focusable for this move only, or every click on the page's empty space would focus it.
          content.tabIndex = -1
          content.addEventListener("blur", () => content.removeAttribute("tabindex"), { once: true })
          content.focus()
        }}
        className="sr-only rounded-radius-sm bg-background text-[13px] text-foreground shadow-elev-1 focus:not-sr-only focus:fixed focus:start-3 focus:top-2 focus:z-[60] focus:border focus:border-border focus:px-3 focus:py-2"
      >
        {t("Skip to content")}
      </a>
      {/* Ask AI keeps the site header on phones too; other focused routes draw their own. */}
      <Header desktopOnly={isActionRoute && pathname !== "/ask"} />
      <WrongNetworkBanner />
      {/* In the flow under the header, so the Sandbox / testnet notice never covers page content. An action page's
          full-screen flow on phones (Swap too, and Ask AI) has its own header, which the strip would sit above: it shows from lg
          only, and Ask AI draws it under its own phone header. Every notice shows there, one at a time: a slow network
          switch, a position close to liquidation, test funds on their way or a page's own notice takes the network notice's
          place, the most urgent first. The test-funds notice is outside the page tree, so it outlives the onboarding
          page and a network switch. */}
      <NetworkNoticeSlot
        fullScreenFlow={pathname.startsWith("/actions/") || pathname === "/swap" || pathname.startsWith("/ask")}
        urgent={
          <>
            <NetworkSwitchBanner />
            <CriticalMomentBanner />
            <TestnetFundingNotice />
            <PageNoticeStrip />
          </>
        }
      />
      <div
        key={treeKey}
        ref={contentRef}
        id="page-content"
        className={cn(
          "outline-none",
          isActionRoute ? "min-h-[100dvh] lg:min-h-0 lg:flex-1" : "flex-1",
          // Ask AI's page is the window less the header on phones (ASK_AI_ROOT_CLASS): a window-tall tree under the
          // header let the page scroll 56px, and the chat's top row slid under the header (F24).
          fillsWindow && "max-lg:min-h-0 lg:flex lg:flex-col",
          "transition-opacity duration-200 ease-out",
          switching && "pointer-events-none opacity-40",
          onboardingHold && "invisible",
          treeKey !== firstTreeKey && "network-mode-enter",
        )}
        aria-busy={switching || onboardingHold || undefined}
      >
        {unconnected && routeNeedsDeployment(pathname) ? <NetworkNotConnected mode={unconnected} /> : children}
      </div>
      {/* Below lg the same links sit at the page's end; focused routes keep their own full-screen chrome there. */}
      {isActionRoute ? null : <CompactFooter />}
      {/* Desktop only, fixed: the wrapper's lg:pb-8 keeps the last row of every page above it. */}
      <DesktopFooter />
    </div>
  )
}
