"use client"

import { useEffect, useSyncExternalStore, type ComponentType, type ReactNode } from "react"
import { whenPageIdle } from "@/app/components/deferred-render"

/** How long after the page's load the idle download may wait at most. */
const PRELOAD_IDLE_TIMEOUT_MS = 3000

export type PreloadedComponent<P> = ComponentType<P> & {
  preload: () => Promise<void>
  /** True once the code is in: the component then draws itself, not its fallback. */
  useLoaded: () => boolean
}

/** `fallback` still covers the server render, hydration and a click before the download has finished. */
export function preloadedComponent<P extends object>(
  load: () => Promise<ComponentType<P>>,
  fallback: (props: P) => ReactNode,
): PreloadedComponent<P> {
  let loaded: ComponentType<P> | null = null
  let pending: Promise<void> | null = null
  const listeners = new Set<() => void>()

  const preload = () => {
    pending ??= load().then(
      (component) => {
        loaded = component
        for (const listener of [...listeners]) listener()
      },
      (error: unknown) => {
        pending = null
        throw error
      },
    )
    return pending
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const getLoaded = () => loaded
  const getServerLoaded = () => null

  function Preloaded(props: P) {
    // The server snapshot (null) keeps hydration on the fallback, as the server drew it; a mount after that renders the loaded component at once.
    const Component = useSyncExternalStore(subscribe, getLoaded, getServerLoaded)
    useEffect(() => {
      if (!loaded) void preload().catch(() => undefined)
    }, [])
    return Component ? <Component {...props} /> : <>{fallback(props)}</>
  }

  const useLoaded = () => useSyncExternalStore(subscribe, getLoaded, getServerLoaded) !== null

  if (typeof window !== "undefined") {
    whenPageIdle(() => void preload().catch(() => undefined), PRELOAD_IDLE_TIMEOUT_MS)
  }

  return Object.assign(Preloaded, { preload, useLoaded })
}
