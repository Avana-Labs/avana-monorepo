"use client"

import { useEffect, useState, type ComponentType } from "react"
import { prefetchSearchIndex } from "@/app/lib/search/search-index-client"
import { registerSearchShortcut } from "./search-shortcut"
import { SearchTrigger } from "./search-trigger"

type SearchComponent = ComponentType<{
  iconOnly?: boolean
  tone?: "nav" | "brand" | "header"
  initialOpen?: boolean
}>
let searchPromise: Promise<SearchComponent> | null = null
const loadSearchCommand = () => {
  searchPromise ??= import("./search-command").then((mod) => mod.SearchCommand)
  return searchPromise
}

function IntentLoadedSearch({ iconOnly = false, tone = "nav" }: { iconOnly?: boolean; tone?: "nav" | "brand" | "header" }) {
  const [requested, setRequested] = useState(false)
  const [Loaded, setLoaded] = useState<SearchComponent | null>(null)
  const request = () => {
    prefetchSearchIndex()
    setRequested(true)
  }

  // Once the page is idle, the palette's code and its results load, so a press opens it on its results (never on
  // "Loading results", Josue 23 Dec). Idle only: it never competes with the page's own first load. The CDN answers the
  // read, and a pointer or the focus reaching the trigger first asks for it at once.
  useEffect(() => {
    const warm = () => {
      void loadSearchCommand()
      prefetchSearchIndex()
    }
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 4000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(warm, 2000)
    return () => window.clearTimeout(id)
  }, [])

  // Until the palette's code loads, "/" and Ctrl/Cmd+K load it and open it; the loaded palette then takes the keys.
  useEffect(() => {
    if (requested) return
    return registerSearchShortcut(request)
  }, [requested])

  useEffect(() => {
    if (!requested) return
    let active = true
    void loadSearchCommand().then((Component) => {
      if (active) setLoaded(() => Component)
    })
    return () => {
      active = false
    }
  }, [requested])

  if (Loaded) return <Loaded iconOnly={iconOnly} tone={tone} initialOpen />
  return (
    <SearchTrigger
      iconOnly={iconOnly}
      tone={tone}
      onIntent={() => {
        void loadSearchCommand()
        prefetchSearchIndex()
      }}
      onClick={request}
    />
  )
}

/** The full search trigger. In the desktop header (`tone="header"`) it is a field that turns into the icon when the header is narrow. */
export function LazySearchCommand({ tone = "nav" }: { tone?: "nav" | "header" } = {}) {
  return <IntentLoadedSearch tone={tone} />
}

export function LazySearchCommandIconOnly({ tone = "nav" }: { tone?: "nav" | "brand" | "header" } = {}) {
  return <IntentLoadedSearch iconOnly tone={tone} />
}
