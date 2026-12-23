"use client"

import { useEffect, useState, type ComponentType } from "react"
import { MoreHorizontal } from "@/app/components/icons"
import { useTranslation } from "@/app/lib/i18n/use-translation"
import { useHydrated } from "@/app/lib/siwe/use-siwe-auth"
import { whenPageIdle } from "@/app/components/deferred-render"

type HeaderMoreComponent = ComponentType<{ initialOpen?: boolean }>
let moreSheetPromise: Promise<HeaderMoreComponent> | null = null
const loadMoreSheet = () => {
  moreSheetPromise ??= import("./site-chrome/header-more-sheet").then(
    (mod) => mod.HeaderMoreSheet,
    (error: unknown) => {
      moreSheetPromise = null
      throw error
    },
  )
  return moreSheetPromise
}

/** The same 36px round button the loaded sheet draws, so nothing moves when it takes over. */
const ROUND_BUTTON_CLASS =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-foreground outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40 [-webkit-tap-highlight-color:transparent]"

/**
 * The phone header's "⋯" (network, theme, Settings). Its sheet's code (Radix) stays off the header's critical path: it
 * downloads when the page is idle or on intent, and the first tap opens it.
 */
export function LazyHeaderMore() {
  const { t } = useTranslation()
  const hydrated = useHydrated()
  const [requested, setRequested] = useState(false)
  const [Loaded, setLoaded] = useState<HeaderMoreComponent | null>(null)

  useEffect(() => whenPageIdle(() => void loadMoreSheet().catch(() => undefined), 4000), [])

  useEffect(() => {
    if (!requested) return
    let active = true
    void loadMoreSheet().then((Component) => {
      if (active) setLoaded(() => Component)
    })
    return () => {
      active = false
    }
  }, [requested])

  if (Loaded) return <Loaded initialOpen />
  const intent = () => void loadMoreSheet().catch(() => undefined)
  return (
    <button
      type="button"
      aria-label={t("More")}
      title={t("More")}
      disabled={!hydrated}
      onPointerEnter={intent}
      onFocus={intent}
      onTouchStart={intent}
      onClick={() => setRequested(true)}
      className={ROUND_BUTTON_CLASS}
    >
      <MoreHorizontal aria-hidden className="size-[18px]" />
    </button>
  )
}
