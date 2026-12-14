"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/** Below md every sheet is a bottom sheet (globals.css `.app-sheet`), so dragging only applies there. */
const SHEET_MAX_WIDTH = 768

/**
 * Drag-down-to-close for a bottom sheet: spread `handleProps` on the grabber and `style` on the sheet. Past a quarter
 * of the sheet's height (at least 120px), or a quick flick, the sheet closes; otherwise it springs back.
 */
export function useSheetDrag(onClose: () => void) {
  const [offset, setOffset] = React.useState(0)
  const [dragging, setDragging] = React.useState(false)
  const sheetRef = React.useRef<HTMLElement | null>(null)
  const drag = React.useRef<{ id: number; startY: number; startT: number; height: number } | null>(null)

  const onPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (window.innerWidth >= SHEET_MAX_WIDTH) return
    drag.current = { id: event.pointerId, startY: event.clientY, startT: performance.now(), height: sheetRef.current?.offsetHeight ?? 0 }
    setDragging(true)
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }, [])
  const onPointerMove = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    setOffset(Math.max(0, event.clientY - state.startY))
    event.preventDefault()
  }, [])
  const end = React.useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = drag.current
      if (!state || state.id !== event.pointerId) return
      drag.current = null
      setDragging(false)
      const moved = Math.max(0, event.clientY - state.startY)
      const velocity = moved / Math.max(1, performance.now() - state.startT)
      setOffset(0)
      if (!cancelled && (moved > Math.max(120, state.height * 0.25) || (moved > 40 && velocity > 0.6))) onClose()
    },
    [onClose],
  )

  return {
    sheetRef,
    dragging,
    style: offset ? ({ transform: `translateY(${offset}px)` } as React.CSSProperties) : undefined,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: React.PointerEvent<HTMLElement>) => end(event, false),
      onPointerCancel: (event: React.PointerEvent<HTMLElement>) => end(event, true),
    },
  }
}

/** The sheet's grabber: a small grey pill, the drag target. Hidden from md, where the sheet is a centred pop-up. */
export function SheetHandle({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div aria-hidden className={cn("app-sheet-handle md:hidden", className)} {...props}>
      <div className="app-sheet-grabber" />
    </div>
  )
}
