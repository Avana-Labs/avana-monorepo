"use client"

import { useEffect, useState } from "react"
import { useTranslation } from "@/app/lib/i18n/use-translation"

/** Marks a bar pinned to the bottom of a narrow viewport (detail action bar, action footer). */
export const MOBILE_BOTTOM_BAR_ATTRIBUTE = "data-mobile-bottom-bar"

const GAP_PX = 8

/** How far the bottom bars currently reach up from the viewport's bottom edge. */
function bottomBarsReach(): number {
  const height = window.innerHeight
  let reach = 0
  for (const bar of document.querySelectorAll(`[${MOBILE_BOTTOM_BAR_ATTRIBUTE}]`)) {
    const rect = bar.getBoundingClientRect()
    if (rect.height === 0 || rect.top >= height || rect.bottom < height - 1) continue
    reach = Math.max(reach, height - rect.top)
  }
  return reach
}

/**
 * "You're in Sandbox. All activity is simulated." Stays on screen for as long as the tab is in
 * Sandbox, on every page and after every reload: Sandbox balances are not real money and the
 * page always says so. A small pill in the bottom-left corner (centred on narrow screens, above
 * any bottom action bar); it passes clicks through and sits under menus and dialogs.
 */
export function SandboxNotice() {
  const { t } = useTranslation()
  const [lift, setLift] = useState(0)

  useEffect(() => {
    let frame = 0
    const measure = () => {
      window.cancelAnimationFrame(frame)
      frame = window.requestAnimationFrame(() => setLift(bottomBarsReach()))
    }
    measure()
    // Bars mount and unmount with navigation; a slow poll catches them without observing the DOM.
    const poll = window.setInterval(measure, 500)
    window.addEventListener("resize", measure)
    window.addEventListener("scroll", measure, { passive: true })
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearInterval(poll)
      window.removeEventListener("resize", measure)
      window.removeEventListener("scroll", measure)
    }
  }, [])

  return (
    <div
      data-testid="sandbox-notice"
      className="pointer-events-none fixed inset-x-0 z-[45] flex justify-center px-4 transition-[bottom] duration-200 lg:inset-x-auto lg:left-4 lg:px-0"
      style={{ bottom: lift > 0 ? `${lift + GAP_PX}px` : "calc(0.75rem + env(safe-area-inset-bottom))" }}
    >
      <div
        role="status"
        className="max-w-full truncate rounded-full border border-border bg-background/90 px-3 py-1.5 text-center text-[12px] font-medium leading-4 text-foreground shadow-elev-2 backdrop-blur dark:border-white/12 dark:bg-[#1a1a1a]/90"
      >
        <span aria-hidden className="mr-1.5 inline-block size-1.5 rounded-full bg-brand align-middle" />
        {t("You're in Sandbox. All activity is simulated.")}
      </div>
    </div>
  )
}
