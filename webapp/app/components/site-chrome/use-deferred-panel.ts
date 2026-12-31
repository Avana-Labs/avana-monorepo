"use client"

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react"
import type { PreloadedComponent } from "@/app/components/preloaded-component"
import { useOneOverlay, type OneOverlay } from "./one-overlay"

/** What a panel gets from the header, which keeps its button and its open state while the panel's code loads. */
export type PanelControl = {
  open: boolean
  onOpenChange: (open: boolean) => void
  triggerRef: MutableRefObject<HTMLButtonElement | null>
  overlay: OneOverlay
}

/** A press this soon after the panel showed (or after the press before it) belongs to the presses that opened it, so it never closes it. */
export const REPEAT_PRESS_MS = 400
const RETRY_MS = 1500

/**
 * A header button whose panel's code loads apart. One press opens the panel, however long the code takes: the press is
 * kept, more presses change nothing, and a failed download is tried again. The button stays the same element throughout.
 */
export function useDeferredPanel<P extends object>(
  Panel: PreloadedComponent<P>,
  { initialOpen = false, pressCloses = true }: { initialOpen?: boolean; pressCloses?: boolean } = {},
) {
  const loaded = Panel.useLoaded()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(initialOpen)
  const [used, setUsed] = useState(initialOpen)
  const overlay = useOneOverlay(open, () => setOpen(false))
  const lastPress = useRef(0)
  const loading = open && !loaded

  useEffect(() => {
    if (!loading) return
    let timer: number | undefined
    let active = true
    const attempt = () => {
      Panel.preload().catch(() => {
        if (active) timer = window.setTimeout(attempt, RETRY_MS)
      })
    }
    attempt()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [Panel, loading])

  useEffect(() => {
    if (open && loaded) lastPress.current = performance.now()
  }, [open, loaded])

  const onOpenChange = useCallback((next: boolean) => {
    if (next) setUsed(true)
    setOpen(next)
  }, [])
  const onClick = () => {
    const now = performance.now()
    const repeat = now - lastPress.current < REPEAT_PRESS_MS
    lastPress.current = now
    if (!open) onOpenChange(true)
    else if (pressCloses && loaded && !repeat) onOpenChange(false)
  }
  const onIntent = () => void Panel.preload().catch(() => undefined)

  const control: PanelControl = { open, onOpenChange, triggerRef, overlay }
  return {
    control,
    loaded,
    loading,
    /** True from the first press on: the panel mounts then, and stays for its closing motion. */
    used,
    onIntent,
    /** For the button. `data-panel-loading` dims it at once (globals.css) until the panel shows. */
    triggerProps: {
      ref: triggerRef,
      "aria-haspopup": "dialog",
      "aria-expanded": open && loaded,
      "aria-busy": loading || undefined,
      "data-panel-loading": loading ? "" : undefined,
      "data-state": open ? "open" : "closed",
      onClick,
      onPointerEnter: onIntent,
      onFocus: onIntent,
      onTouchStart: onIntent,
    } as const,
  }
}

/** A header panel's `onOpenAutoFocus`: the panel itself takes the focus, as a pop-up does (components/ui/dialog), so the keyboard goes on into it with Tab and a press shows no ring and raises no phone keyboard. */
export function focusPanelOnOpen(event: Event) {
  event.preventDefault()
  ;(event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true })
}

/** For a non-modal panel with no trigger inside it: a press on its button is the button's to handle, and closing returns the focus there unless a press elsewhere closed it. */
export function usePanelDismiss({ triggerRef, overlay }: PanelControl) {
  const leftByPress = useRef(false)
  return {
    onInteractOutside: (event: Event) => {
      if (event.target instanceof Node && triggerRef.current?.contains(event.target)) event.preventDefault()
      else leftByPress.current = true
    },
    onCloseAutoFocus: (event: Event) => {
      overlay.onCloseAutoFocus(event)
      if (!event.defaultPrevented && !leftByPress.current) triggerRef.current?.focus()
      event.preventDefault()
      leftByPress.current = false
    },
  }
}
