"use client"

import { useCallback, useEffect } from "react"
import { preloadedComponent } from "@/app/components/preloaded-component"
import { prefetchSearchIndex } from "@/app/lib/search/search-index-client"
import { registerSearchShortcut } from "./search-shortcut"
import { SearchTrigger } from "./search-trigger"
import { useDeferredPanel, type PanelControl } from "./site-chrome/use-deferred-panel"

const SearchPalette = preloadedComponent<{ control: PanelControl }>(
  () => import("./search-command").then((mod) => mod.SearchCommand),
  () => null,
)

function IntentLoadedSearch({ iconOnly = false, tone = "nav" }: { iconOnly?: boolean; tone?: "nav" | "brand" | "header" }) {
  const panel = useDeferredPanel(SearchPalette, { pressCloses: false })
  const { onOpenChange } = panel.control

  // Once the page is idle its results load too, so a press opens it on them (never on "Loading results").
  useEffect(() => {
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(prefetchSearchIndex, { timeout: 4000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(prefetchSearchIndex, 2000)
    return () => window.clearTimeout(id)
  }, [])

  const openSearch = useCallback(() => {
    prefetchSearchIndex()
    onOpenChange(true)
  }, [onOpenChange])
  useEffect(() => registerSearchShortcut(openSearch), [openSearch])

  return (
    <>
      {/* `contents`: the wrapper adds no box; it only tells a press on a search trigger from one elsewhere in the header. */}
      <span data-search-trigger="" className="contents">
        <SearchTrigger
          iconOnly={iconOnly}
          tone={tone}
          open={panel.control.open && panel.loaded}
          loading={panel.loading}
          onIntent={() => {
            panel.onIntent()
            prefetchSearchIndex()
          }}
          onClick={openSearch}
        />
      </span>
      {panel.used ? <SearchPalette control={panel.control} /> : null}
    </>
  )
}

export function LazySearchCommand({ tone = "nav" }: { tone?: "nav" | "header" } = {}) {
  return <IntentLoadedSearch tone={tone} />
}

export function LazySearchCommandIconOnly({ tone = "nav" }: { tone?: "nav" | "brand" | "header" } = {}) {
  return <IntentLoadedSearch iconOnly tone={tone} />
}
