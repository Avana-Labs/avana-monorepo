"use client"

import { createContext, useContext, useEffect, type ReactNode } from "react"
import { PageCloseButton } from "@/app/components/page-close-button"
import { cn } from "@/lib/utils"
import type { ActionPageMode, ActionStage } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { PhonePinnedButtonContext } from "@/app/components/action-page/phone-pinned-button"
import { ActionFlowHeader } from "@/app/components/action-page/action-flow-header"
import { useActionClose } from "@/app/components/action-page/action-close"
import { MorphScope } from "@/app/components/morph"

/**
 * True when an action form renders inside the app's bottom sheet or pop-up (portfolio buttons, Ask AI): the shell drops
 * its page chrome (step bar, logo, Close, title, full height) so only the form cards and the main button show.
 */
export const ActionInSheetContext = createContext(false)

type ActionPageShellProps = {
  mode?: ActionPageMode
  density?: "default" | "sidebar" | "home"
  title: string
  hideTitle?: boolean
  hideClose?: boolean
  flowHeaderStage?: ActionStage
  /** False for flows with no Select stage, so the header reads "Step 1 of 3". */
  flowHeaderHasSelectStep?: boolean
  onClose?: () => void
  closeHref?: string
  children: ReactNode
  footer?: ReactNode
  className?: string
}

export function ActionPageShell({
  mode = "page",
  density = "default",
  title,
  hideTitle = false,
  hideClose = false,
  flowHeaderStage,
  flowHeaderHasSelectStep,
  onClose,
  closeHref,
  children,
  footer,
  className,
}: ActionPageShellProps) {
  const { t } = useTranslation()
  const closeAction = useActionClose(closeHref, mode === "embedded")
  const inSheet = useContext(ActionInSheetContext)
  const pinPhoneButton = mode === "page" && density === "default" && !inSheet
  const showChrome = !inSheet
  const showTitleBlock = showChrome && !hideTitle
  const showFlowHeader = showChrome && !hideClose && flowHeaderStage != null

  // Full-screen action flows open as their own route (the table/hero "popup" CTAs
  // navigate here), but Next preserves the launching page's window scroll — so the
  // flow would open mid-scroll with its header cut off. Reset to the top on mount.
  // Embedded flows live inside another scroll context, so leave those untouched.
  useEffect(() => {
    if (mode === "page" || mode === "overlay") {
      window.scrollTo(0, 0)
    }
  }, [mode])

  const handleClose = () => {
    if (onClose) {
      onClose()
      return
    }
    closeAction()
  }

  return (
    <div
      className={cn(
        "group/action flex min-h-0 w-full flex-col bg-background text-foreground",
        // Desktop: under the site header (48px), the notice band (24px) and above the footer's room (32px), so the page
        // fills what is between them and a page that fits never scrolls.
        // The page's first line sits where every page's does (Umbrella's top padding). On a short window (a 1280x720
        // laptop, under 630px of page) that space gives way first, so the main button clears the footer bar unscrolled.
        mode === "page" && !inSheet && "min-h-[100dvh] lg:min-h-[calc(100dvh-104px)] lg:pt-[clamp(0px,calc(100dvh-630px),40px)]",
        inSheet && "bg-transparent",
        mode === "overlay" && "fixed inset-0 z-50 min-h-[100dvh]",
        mode === "embedded" && density === "sidebar" && "rounded-none border-0 bg-transparent shadow-none",
        mode === "embedded" && density === "home" && "rounded-none border-0 bg-transparent shadow-none",
        mode === "embedded" && density === "default" && "rounded-radius-xl",
        className,
      )}
      data-testid="action-page-shell"
      data-mode={mode}
      // The shared action surfaces size off this (group/action): the sidebar and the full page are one design.
      data-density={density}
    >
      {showFlowHeader ? (
        <ActionFlowHeader stage={flowHeaderStage} onClose={handleClose} hasSelectStep={flowHeaderHasSelectStep} />
      ) : null}

      {showChrome && !hideClose && !showFlowHeader ? (
        // Close shows at every width below lg, as in the step bar (M15): the site header, which leads away from lg up,
        // is hidden below it on a full-page action and /swap.
        <div className="flex items-center justify-end gap-1.5 px-4 pb-1 pt-3 sm:px-6 lg:hidden" data-testid="action-page-close-row">
          <PageCloseButton onClick={handleClose} />
        </div>
      ) : null}

      <div
        className={cn(
          "mx-auto flex w-full flex-1 flex-col",
          density === "home" && "max-w-none gap-2 px-0 pb-0",
          density === "sidebar" && "max-w-none gap-4 px-0 pb-0",
          density === "default" && !inSheet && "max-w-[560px] gap-4 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:px-6",
          density === "default" && inSheet && "max-w-none gap-4 px-0 pb-0",
          // Desktop standalone pages match the home Swap box (460px of content); phones and the sidebar keep theirs.
          mode === "page" && density === "default" && !inSheet && "lg:max-w-[460px] lg:px-0",
          showFlowHeader && density === "default" && "pt-12 lg:pt-0",
          // The phone's pinned button covers the screen's last strip: the content ends above it.
          pinPhoneButton && "max-md:pb-[calc(env(safe-area-inset-bottom)+6rem)]",
        )}
      >
        {/* No step row on desktop: the stepper is phone-only and its Close shows below lg (ActionFlowHeader). */}
        {/* The title alone: no description line under it on any step (C24). */}
        {showTitleBlock ? (
          <div className="pb-5">
            <h1 className="text-[1.5rem] font-semibold tracking-[-0.03em] text-foreground sm:text-[1.625rem] sm:font-medium">
              {t(title)}
            </h1>
          </div>
        ) : null}

        {/* One gap between every stacked card and the button, on every surface: Swap's thin 4px Sell/Buy gap. On desktop
            an action's distortion wave stays in here (`actionWaveSurface`); the nearest card around it wins. */}
        <div className={cn("flex min-h-0 flex-1 flex-col gap-1")} data-wave-surface="">
          <PhonePinnedButtonContext.Provider value={pinPhoneButton}>
            <MorphScope fromHref={mode === "page" ? closeHref : undefined}>{children}</MorphScope>
          </PhonePinnedButtonContext.Provider>
        </div>

        {footer ? <div className="mt-4">{footer}</div> : null}
      </div>
    </div>
  )
}
