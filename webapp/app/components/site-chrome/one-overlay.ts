"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"

/** Each one announces itself as it opens, and every other open one closes at once, in the same frame (a layout effect, before paint), so two never show together, not even for a frame. */
const OVERLAY_OPEN_EVENT = "avana:overlay-open"

const openOverlays = new Set<string>()

export function announceOverlayOpen(id: string): void {
  window.dispatchEvent(new CustomEvent<string>(OVERLAY_OPEN_EVENT, { detail: id }))
}

export function anyOverlayOpen(): boolean {
  return openOverlays.size > 0
}

export type OneOverlay = {
  instantProps: { "data-instant-close": "" | undefined }
  onCloseAutoFocus: (event: Event) => void
}

/** What it returns goes on the overlay's content (and, for search, is mirrored on its scrim): - `instantProps`: `data-instant-close` while this overlay leaves because another took over, so it is hidden at once (globals.css) instead of fading out under the new one. */
export function useOneOverlay(open: boolean, closeNow: () => void): OneOverlay {
  const id = useId()
  const openRef = useRef(open)
  const closeRef = useRef(closeNow)
  const [takenOver, setTakenOver] = useState(false)
  const [shownOpen, setShownOpen] = useState(open)
  if (shownOpen !== open) {
    setShownOpen(open)
    if (open) setTakenOver(false)
  }

  useLayoutEffect(() => {
    closeRef.current = closeNow
  })

  useLayoutEffect(() => {
    openRef.current = open
    if (open) {
      openOverlays.add(id)
      announceOverlayOpen(id)
    } else {
      openOverlays.delete(id)
    }
  }, [id, open])

  useEffect(() => () => void openOverlays.delete(id), [id])

  useEffect(() => {
    const onOverlayOpen = (event: Event) => {
      if ((event as CustomEvent<string>).detail === id) return
      setTakenOver(true)
      if (!openRef.current) return
      openRef.current = false
      openOverlays.delete(id)
      closeRef.current()
    }
    window.addEventListener(OVERLAY_OPEN_EVENT, onOverlayOpen)
    return () => window.removeEventListener(OVERLAY_OPEN_EVENT, onOverlayOpen)
  }, [id])

  return {
    instantProps: { "data-instant-close": takenOver && !open ? "" : undefined },
    onCloseAutoFocus: (event) => {
      if (anyOverlayOpen()) event.preventDefault()
    },
  }
}
