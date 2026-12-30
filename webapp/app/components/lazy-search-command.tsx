"use client"

import { useCallback, useEffect } from "react"
import { whenVisitorActive } from "@/app/components/deferred-render"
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

  // Its results load once the visitor is active (and on a hover, focus or touch of the trigger), so a press opens it on them; a page's own load never asks for them.
  useEffect(() => whenVisitorActive(prefetchSearchIndex, 4000), [])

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
