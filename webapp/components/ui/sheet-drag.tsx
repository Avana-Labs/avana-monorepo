"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

/** Below md every sheet is a bottom sheet (globals.css `.app-sheet`), so dragging only applies there. */
const SHEET_MAX_WIDTH = 768

/**
 * The expanded sheet's height: the screen below the site header, with a small gap so its rounded top still shows
 * (Josue, 23 Dec: dragged all the way up, a sheet stops under the phone header instead of covering it).
 */
function fullHeight(): number {
  const header = document.querySelector("[data-site-header]")
  const headerBottom = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0
  return Math.max(0, window.innerHeight - headerBottom - 8)
}
/**
 * How long a snap animates (globals.css `--sheet-snap`, 320ms, and a little over); the rest height goes back to auto
 * after it.
 */
const SNAP_MS = 340

/**
 * How long after the visitor changes a sheet's view (`view` in `useSheetDrag`) its new content may still arrive and be
 * eased to: the view's own rows render at once, a lazily loaded part a moment later.
 */
const VIEW_EASE_WINDOW_MS = 500

/**
 * A framed sheet (globals.css `.app-sheet-framed`) eases to its content's new height when the visitor changes the view
 * inside it (the "⋯" sheet's Theme list and back) instead of jumping: the sheet is held at its old height for one
 * frame, then set to the new one, and the `height` transition runs between them. Only right after such a change
 * (`armed`), at rest (`idle`), on phones, and never for reduced motion. Content that arrives on its own (data, a
 * lazily loaded part) never eases: during the open slide a second, slower growth read as the sheet hesitating (Josue,
 * 23 Dec). Returns the cleanup.
 */
function easeContentHeight(sheet: HTMLElement, idle: () => boolean, armed: () => boolean): () => void {
  const body = sheet.querySelector<HTMLElement>(":scope > .app-sheet-body")
  if (!body || typeof ResizeObserver === "undefined") return () => {}
  const reduced = typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null
  let last = 0
  let target = ""
  let timer: number | undefined
  const release = () => {
    timer = undefined
    // Only the value set here: a drag's own height (set by React) stays.
    if (sheet.style.getPropertyValue("--app-sheet-height") === target) sheet.style.removeProperty("--app-sheet-height")
    last = sheet.offsetHeight
  }
  const measure = () => {
    if (sheet.getAttribute("data-state") === "closed") return
    if (!idle() || window.innerWidth >= SHEET_MAX_WIDTH || reduced?.matches) {
      last = 0
      return
    }
    const easing = timer !== undefined
    if (!easing && !armed()) {
      last = sheet.offsetHeight
      return
    }
    const from = easing ? sheet.getBoundingClientRect().height : last
    window.clearTimeout(timer)
    timer = undefined
    sheet.style.removeProperty("--app-sheet-height")
    const next = sheet.offsetHeight
    if (!from || Math.abs(next - from) < 2) {
      last = next
      return
    }
    sheet.style.setProperty("--app-sheet-height", `${from}px`)
    void sheet.offsetHeight
    target = `${next}px`
    sheet.style.setProperty("--app-sheet-height", target)
    timer = window.setTimeout(release, SNAP_MS)
  }
  const observer = new ResizeObserver(measure)
  const watch = () => {
    observer.disconnect()
    if (body.firstElementChild) observer.observe(body.firstElementChild)
  }
  // A view that swaps the body's own child is followed too.
  const children = new MutationObserver(watch)
  children.observe(body, { childList: true })
  watch()
  return () => {
    observer.disconnect()
    children.disconnect()
    window.clearTimeout(timer)
  }
}

/** The custom properties `holdWhileClosing` sets, so it only ever removes its own. */
const HELD_PROPS = ["--app-sheet-height", "--app-sheet-max"] as const

/**
 * Keeps a sheet at the height it had when it began to close, until it is gone: content that changes during the exit
 * slide (a view reset, a page change, data arriving) never resizes it on the way down. A sheet opened again before its
 * exit ended lets go and calls `reopened`. Returns the cleanup.
 */
function holdWhileClosing(sheet: HTMLElement, reopened: () => void): () => void {
  if (typeof MutationObserver === "undefined") return () => {}
  let held = ""
  // The values the sheet's owner had set (its rest cap), put back if it opens again: React only writes a style
  // property when its own value changes, so a removed one would stay gone.
  const before = new Map<string, string>()
  const onState = () => {
    const state = sheet.getAttribute("data-state")
    if (state === "closed" && !held) {
      held = `${sheet.getBoundingClientRect().height}px`
      for (const prop of HELD_PROPS) {
        before.set(prop, sheet.style.getPropertyValue(prop))
        sheet.style.setProperty(prop, held)
      }
      // Opened again before it is gone, it slides in again.
      sheet.removeAttribute(ENTERED_ATTR)
    } else if (state === "open" && held) {
      for (const prop of HELD_PROPS) {
        if (sheet.style.getPropertyValue(prop) !== held) continue
        const value = before.get(prop)
        if (value) sheet.style.setProperty(prop, value)
        else sheet.style.removeProperty(prop)
      }
      sheet.style.removeProperty("--app-sheet-exit-from")
      held = ""
      reopened()
    }
  }
  const observer = new MutationObserver(onState)
  observer.observe(sheet, { attributes: true, attributeFilter: ["data-state"] })
  return () => observer.disconnect()
}

/**
 * Set once a sheet's slide-in has played (globals.css): its open animation is then off for good, so a drag, which
 * turns animations off while the finger moves, does not replay the slide-in from the bottom when it lets go.
 */
const ENTERED_ATTR = "data-sheet-entered"

function markEntered(sheet: HTMLElement): () => void {
  const onEnd = (event: AnimationEvent) => {
    if (event.target === sheet && sheet.getAttribute("data-state") === "open") sheet.setAttribute(ENTERED_ATTR, "")
  }
  sheet.addEventListener("animationend", onEnd)
  return () => sheet.removeEventListener("animationend", onEnd)
}

type Snap = "rest" | "full"
type DragState = { id: number; startY: number; startT: number; startH: number; startSnap: Snap; lastY: number; lastT: number; v: number }

/**
 * A bottom sheet's drag (Josue, 23 Dec, after Claude's own sheets): it opens at its rest height (60% of the screen at
 * most), the grabber drags it up to the full screen and back down, and down past its rest height it closes. A flick
 * counts as well as a long drag; a release in between snaps to the nearer height. Spread `handleProps` on the grabber
 * and `style` on the sheet; set `sheetRef.current` to the sheet element. `expandable: false` keeps drag-down
 * to close only (the phone menu, a short list that always fits). `restMax` sets a taller cap at rest than 60%.
 *
 * Every opening is one motion straight to the sheet's final size: each new sheet element starts at rest, and nothing
 * eases its height during the open, the close or content arriving. Only a change of `view` (a key the owner changes
 * when the visitor opens another view inside the sheet) eases the sheet to its new content's height.
 */
export function useSheetDrag(
  onClose: () => void,
  { expandable = true, restMax, view }: { expandable?: boolean; restMax?: string; view?: string } = {},
) {
  const [snap, setSnap] = React.useState<Snap>("rest")
  const [live, setLive] = React.useState<number | null>(null)
  const [settle, setSettle] = React.useState<number | null>(null)
  const [dragFrom, setDragFrom] = React.useState<Snap | null>(null)
  const [fullPx, setFullPx] = React.useState(0)
  const restHeight = React.useRef(0)
  const drag = React.useRef<DragState | null>(null)
  const settleTimer = React.useRef<number | undefined>(undefined)
  // Whether the sheet sits at rest with no drag or snap running: only then does a view change ease its height.
  const idle = React.useRef(true)
  React.useLayoutEffect(() => {
    idle.current = live === null && snap === "rest" && settle === null
  })
  // Until when a content resize eases: set when `view` changes, never by the first render or an opening.
  const armedUntil = React.useRef(0)
  const shownView = React.useRef(view)
  React.useLayoutEffect(() => {
    if (shownView.current === view) return
    shownView.current = view
    armedUntil.current = performance.now() + VIEW_EASE_WINDOW_MS
  }, [view])
  // A new sheet element (each opening mounts one) starts at rest, whatever the last one was left at; the reset runs
  // in the commit that attaches it, so its first frame is already at rest.
  const resetForOpen = React.useRef(() => {
    window.clearTimeout(settleTimer.current)
    drag.current = null
    armedUntil.current = 0
    setSnap("rest")
    setLive(null)
    setSettle(null)
    setDragFrom(null)
  })
  // The sheet element, set by its owner (`sheetRef.current = node`); attaching it starts the content-height easing.
  const [sheetRef] = React.useState(() => {
    let node: HTMLElement | null = null
    let watched: HTMLElement | null = null
    let stop = () => {}
    const follow = (next: HTMLElement | null) => {
      if (next === watched) return
      stop()
      watched = next
      if (!next) {
        stop = () => {}
        // Gone (its exit has played): back to rest now, so the next opening's first style is already the rest one.
        // Reset only as that opening mounted, a sheet left expanded eased its cap down from full during the slide-in.
        resetForOpen.current()
        return
      }
      resetForOpen.current()
      const stopEase = easeContentHeight(
        next,
        () => idle.current,
        () => performance.now() < armedUntil.current,
      )
      const stopHold = holdWhileClosing(next, () => resetForOpen.current())
      const stopEntered = markEntered(next)
      stop = () => {
        stopEase()
        stopHold()
        stopEntered()
      }
    }
    return {
      get current() {
        return node
      },
      // An inline ref callback hands the same node back (null, then the node) on every render: the easing keeps
      // following it, and only lets go once the node is really gone.
      set current(next: HTMLElement | null) {
        node = next
        if (next) follow(next)
        else
          queueMicrotask(() => {
            if (node === null) follow(null)
          })
      },
    }
  })

  React.useEffect(() => () => window.clearTimeout(settleTimer.current), [])

  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (window.innerWidth >= SHEET_MAX_WIDTH) return
      // A drag during the slide-in ends it where the finger took the sheet; it never plays again on release.
      sheetRef.current?.setAttribute(ENTERED_ATTR, "")
      const height = sheetRef.current?.offsetHeight ?? 0
      if (snap === "rest" && settle === null) restHeight.current = height
      const now = performance.now()
      drag.current = { id: event.pointerId, startY: event.clientY, startT: now, startH: height, startSnap: snap, lastY: event.clientY, lastT: now, v: 0 }
      setLive(height)
      setDragFrom(snap)
      event.currentTarget.setPointerCapture(event.pointerId)
      event.preventDefault()
    },
    [settle, snap],
  )
  const onPointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const state = drag.current
      if (!state || state.id !== event.pointerId) return
      const now = performance.now()
      // Velocity from the last moves, so a flick at the end of a slow drag still counts (px/ms, downward positive).
      if (now > state.lastT) state.v = 0.7 * ((event.clientY - state.lastY) / (now - state.lastT)) + 0.3 * state.v
      state.lastY = event.clientY
      state.lastT = now
      const max = expandable ? fullHeight() : Math.max(state.startH, restHeight.current)
      setLive(Math.min(max, Math.max(0, state.startH - (event.clientY - state.startY))))
      event.preventDefault()
    },
    [expandable],
  )
  const end = React.useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = drag.current
      if (!state || state.id !== event.pointerId) return
      drag.current = null
      const rest = restHeight.current || state.startH
      const height = state.startH - (event.clientY - state.startY)
      const moved = event.clientY - state.startY
      const v = performance.now() - state.lastT > 120 ? 0 : state.v
      setLive(null)
      setDragFrom(null)
      // Closing: well below the rest height, or a quick flick down from rest (from full a flick goes back to rest).
      const closing =
        !cancelled && (height < rest - Math.max(120, rest * 0.25) || (state.startSnap === "rest" && moved > 40 && v > 0.6))
      if (closing) {
        // The exit slides on from where the finger let go (globals.css `app-sheet-out`), not from the rest height.
        sheetRef.current?.style.setProperty("--app-sheet-exit-from", `${Math.max(0, rest - Math.max(0, height))}px`)
        setSnap("rest")
        setSettle(null)
        onClose()
        return
      }
      const full = fullHeight()
      setFullPx(full)
      const projected = height - v * 160
      const target: Snap = expandable && !cancelled && projected > (rest + full) / 2 ? "full" : "rest"
      setSnap(target)
      window.clearTimeout(settleTimer.current)
      if (target === "rest" && (state.startSnap === "full" || height > rest)) {
        // Animate down to the rest height, then let the sheet size to its content again.
        setSettle(rest)
        settleTimer.current = window.setTimeout(() => setSettle(null), SNAP_MS)
      } else setSettle(null)
    },
    [expandable, onClose, sheetRef],
  )

  const rest = restHeight.current
  let style: React.CSSProperties | undefined
  if (live !== null) {
    const grown = live > rest || dragFrom === "full"
    style = {
      // Dragged down from rest the sheet keeps its own cap, so a taller rest sheet does not drop to 60% mid-drag.
      ...(grown ? sizeVars(`${Math.max(live, rest)}px`) : restMax ? { ["--app-sheet-max" as string]: restMax } : null),
      ...(live < rest ? { transform: `translateY(${rest - live}px)` } : null),
    }
  } else if (snap === "full") style = sizeVars(`${fullPx}px`)
  else if (settle !== null) style = sizeVars(`${settle}px`)
  // At rest a sheet sizes to its content up to its cap: 60% (globals.css) unless the caller sets a taller one.
  else if (restMax) style = { ["--app-sheet-max" as string]: restMax }

  return {
    sheetRef,
    dragging: live !== null,
    expanded: snap === "full",
    style,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: React.PointerEvent<HTMLElement>) => end(event, false),
      onPointerCancel: (event: React.PointerEvent<HTMLElement>) => end(event, true),
    },
  }
}

/** The sheet's height and its cap (globals.css reads both, over the 60% rest cap). */
function sizeVars(value: string): React.CSSProperties {
  return { ["--app-sheet-height" as string]: value, ["--app-sheet-max" as string]: value }
}

/** The sheet's grabber: a small grey pill in a full-width strip, the drag target. Hidden from md (a centred pop-up). */
export function SheetHandle({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div aria-hidden className={cn("app-sheet-handle md:hidden", className)} {...props}>
      <div className="app-sheet-grabber" />
    </div>
  )
}
