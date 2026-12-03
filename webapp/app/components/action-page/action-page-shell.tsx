"use client"

import { X } from "@/app/components/icons"
import { useEffect, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import type { ActionPageMode, ActionStage } from "@/app/lib/action-system/contracts"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { ActionFlowHeader, ActionFlowSteps } from "@/app/components/action-page/action-flow-header"
import { useActionClose } from "@/app/components/action-page/action-close"
import { ActionPanelHeaderSlotProvider } from "@/app/components/action-page/action-settings-popover"
import { MorphScope } from "@/app/components/morph"
import { ActionPageTabRow } from "@/app/components/action-page/action-page-tabs"

type ActionPageShellProps = {
  mode?: ActionPageMode
  density?: "default" | "sidebar" | "home"
  title: string
  subtitle?: string
  hideTitle?: boolean
  hideClose?: boolean
  flowHeaderStage?: ActionStage
  /** False for flows with no Select stage, so the header reads "Step 1 of 3". */
  flowHeaderHasSelectStep?: boolean
  flowHeaderMobileOnly?: boolean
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
  subtitle,
  hideTitle = false,
  hideClose = false,
  flowHeaderStage,
  flowHeaderHasSelectStep = true,
  flowHeaderMobileOnly = false,
  onClose,
  closeHref,
  children,
  footer,
  className,
}: ActionPageShellProps) {
  const { t } = useTranslation()
  const closeAction = useActionClose(closeHref, mode === "embedded")
  const showChrome = true
  const showTitleBlock = showChrome && !hideTitle
  const showFlowHeader = showChrome && !hideClose && flowHeaderStage != null
  // The action's header controls (the settings gear) render on the title's line.
  const [titleSlot, setTitleSlot] = useState<HTMLDivElement | null>(null)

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
        // Desktop: under the site header and above the footer, so the page fills what is between them.
        // The page's first line sits where every page's does (Umbrella's top padding).
        mode === "page" && "min-h-[100dvh] lg:min-h-[calc(100dvh-5rem)] lg:pt-10",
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
        <ActionFlowHeader
          stage={flowHeaderStage}
          onClose={handleClose}
          mobileOnly={flowHeaderMobileOnly}
          hasSelectStep={flowHeaderHasSelectStep}
        />
      ) : null}

      {showChrome && !hideClose && !showFlowHeader ? (
        <div className="flex items-center justify-end gap-1.5 px-4 pb-1 pt-3 sm:px-6">
          <button
            type="button"
            aria-label={t("Close")}
            onClick={handleClose}
            className="inline-flex size-11 items-center justify-center rounded-full border border-border/60 bg-surface-2/60 text-muted-foreground shadow-elev-1 backdrop-blur-md transition-colors hover:bg-hover hover:text-foreground"
          >
            <X className="size-5" />
          </button>
        </div>
      ) : null}

      <div
        className={cn(
          "mx-auto flex w-full flex-1 flex-col",
          density === "home" && "max-w-none gap-2 px-0 pb-0",
          density === "sidebar" && "max-w-none gap-4 px-0 pb-0",
          density === "default" && "max-w-[560px] gap-4 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] sm:px-6",
          // Desktop standalone pages match the home Swap box (460px of content); phones and the sidebar keep theirs.
          mode === "page" && density === "default" && "lg:max-w-[460px] lg:px-0",
          showFlowHeader && density === "default" && "pt-12 lg:pt-0",
        )}
      >
        {showFlowHeader && !flowHeaderMobileOnly && density === "default" && flowHeaderStage != null ? (
          <ActionFlowSteps stage={flowHeaderStage} onClose={handleClose} hasSelectStep={flowHeaderHasSelectStep} />
        ) : null}
        {showTitleBlock ? (
          <div className="pb-5">
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-[1.5rem] font-semibold tracking-[-0.03em] text-foreground sm:text-[1.625rem]">
                {t(title)}
              </h1>
              <div ref={setTitleSlot} className="flex shrink-0 items-center" />
            </div>
            {subtitle ? (
              <p className="mt-1.5 text-[15px] leading-relaxed text-muted-foreground">{t(subtitle)}</p>
            ) : null}
          </div>
        ) : null}
        {mode === "page" ? <ActionPageTabRow /> : null}

        {/* One consistent gap between the stacked cards on every surface — the tight
            homepage rhythm (gap-2), not the roomier gap-4 the sidebar/full action
            pages used before. */}
        <div className={cn("flex min-h-0 flex-1 flex-col gap-2")}>
          <MorphScope fromHref={mode === "page" ? closeHref : undefined}>
            {showTitleBlock ? (
              <ActionPanelHeaderSlotProvider node={titleSlot}>{children}</ActionPanelHeaderSlotProvider>
            ) : (
              children
            )}
          </MorphScope>
        </div>

        {footer ? <div className="mt-4">{footer}</div> : null}
      </div>
    </div>
  )
}
