"use client"

import { MoreHorizontal } from "@/app/components/icons"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useDeferredPanel } from "./site-chrome/use-deferred-panel"

const MoreSheet = preloadedComponent(
  () => import("./site-chrome/header-more-sheet").then((mod) => mod.HeaderMoreSheet),
  () => null,
)

/** The phone header's round button: a 36px circle with the hairline border, the icon in the text colour. */
const ROUND_BUTTON_CLASS =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40 data-[state=open]:bg-hover [-webkit-tap-highlight-color:transparent]"

export function LazyHeaderMore() {
  const { t } = useTranslation()
  const panel = useDeferredPanel(MoreSheet)
  return (
    <>
      <button type="button" aria-label={t("More")} title={t("More")} className={ROUND_BUTTON_CLASS} {...panel.triggerProps}>
        <MoreHorizontal aria-hidden className="size-[18px]" />
      </button>
      {/* Mounted closed once its code is in: it reads the wallet's notifications ahead of the first press. */}
      {panel.used || panel.loaded ? <MoreSheet control={panel.control} /> : null}
    </>
  )
}
