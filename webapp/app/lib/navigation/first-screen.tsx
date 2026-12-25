"use client"

import * as navigation from "next/navigation"
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

/**
 * A page opened by a click draws its first screen in its first frame and everything below it right after that frame is
 * painted: the click waits for a screen of work, not for the whole page. Nothing else changes: the server's page, a
 * back/forward move and an address with a #hash draw whole at once, and so does a test without a router.
 *
 * A page the router keeps hidden goes back to its first screen, so showing it again by a click is as light.
 */

/** Next's id for every segment of the page the server sent (its render tree's generateBFCacheId); a click's page gets a later one. */
const SERVED_PAGE_ID = "_b_0_"

/** A back/forward move is under way: its page is whole in its first frame, for the browser to put the scroll back. */
let traversing = false

/** One user of the hook: how to set it, and whether its page is on screen. */
type Part = { set: (whole: boolean) => void; shown: boolean }

/** The parts of hidden pages cut back to their first screen. */
const trimmed = new Set<WeakRef<Part>>()

/** How long after a move its page is surely shown: the hidden pages it did not show are cut back again. */
const TRIM_AGAIN_MS = 1_000

function trim(ref: WeakRef<Part>) {
  // The parts of pages the router has dropped since.
  if (trimmed.size > 64) for (const other of trimmed) if (!other.deref()) trimmed.delete(other)
  trimmed.add(ref)
  ref.deref()?.set(false)
}

function untrimAll() {
  const parts = [...trimmed]
  trimmed.clear()
  for (const ref of parts) ref.deref()?.set(true)
  window.setTimeout(() => {
    for (const ref of parts) if (ref.deref()?.shown === false) trim(ref)
  }, TRIM_AGAIN_MS)
}

if (typeof window !== "undefined") {
  // Capture: ahead of the router's own listener, so the page it shows is already whole.
  window.addEventListener(
    "popstate",
    () => {
      traversing = true
      untrimAll()
    },
    true,
  )
  const pressed = () => {
    traversing = false
  }
  window.addEventListener("pointerdown", pressed, { capture: true, passive: true })
  window.addEventListener("keydown", pressed, { capture: true, passive: true })
  // A link to a place inside a page: that place may be below the first screen.
  window.addEventListener(
    "click",
    (event) => {
      const target = event.target
      if (target instanceof Element && target.closest('a[href*="#"]')) untrimAll()
    },
    true,
  )
}

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

function useOpenedByClick(): boolean {
  let id: unknown
  try {
    id = navigation.useRouter().bfcacheId
  } catch {
    // No router (a unit test's partial mock).
  }
  return typeof id === "string" && id !== SERVED_PAGE_ID
}

function onFirstScreen(startsAt: number | undefined): boolean {
  return startsAt !== undefined && window.innerHeight > startsAt
}

/** Runs `run` once the frame under way is painted; returns a cancel. */
function afterPaint(run: () => void): () => void {
  if (typeof window.requestAnimationFrame !== "function") {
    const timer = window.setTimeout(run, 0)
    return () => window.clearTimeout(timer)
  }
  let timer = 0
  const frame = window.requestAnimationFrame(() => {
    timer = window.setTimeout(run, 0)
  })
  return () => {
    window.cancelAnimationFrame(frame)
    window.clearTimeout(timer)
  }
}

type Options = {
  /** Keep everything mounted while the page is hidden (for content with state of its own). */
  keepWhileAway?: boolean
  /**
   * The least the content can start at, px down the page. A window taller than that may show it, so there it is drawn
   * with the first frame.
   */
  startsAt?: number
}

/**
 * False for the first frame of a page opened by a click, and again for the first frame each time that page is shown
 * again by a click; true otherwise. Draw what the first screen holds while it is false.
 */
export function useAfterFirstFrame({ keepWhileAway = false, startsAt }: Options = {}): boolean {
  const byClick = useOpenedByClick()
  const [whole, setWhole] = useState(
    () => !byClick || traversing || window.location.hash !== "" || onFirstScreen(startsAt),
  )
  const [part] = useState<Part>(() => ({ set: setWhole, shown: false }))
  const trimTimer = useRef(0)
  const openedAt = useRef<string | null>(null)

  useIsomorphicLayoutEffect(() => {
    // Shown, for the first time or again.
    part.shown = true
    window.clearTimeout(trimTimer.current)
    openedAt.current ??= window.location.pathname
    // The window grew while the page was away.
    if (!whole && onFirstScreen(startsAt)) setWhole(true)
    const cancel = whole ? undefined : afterPaint(() => startTransition(() => setWhole(true)))
    return () => {
      part.shown = false
      cancel?.()
      if (keepWhileAway) return
      // A moment later: by then the address tells a page that was left from one hidden in place.
      trimTimer.current = window.setTimeout(() => {
        if (window.location.pathname !== openedAt.current && !onFirstScreen(startsAt)) trim(new WeakRef(part))
      }, 0)
    }
  }, [keepWhileAway, part, startsAt, whole])

  return whole
}

/** How many of `total` rows to draw now: `first` of them in a click's first frame, then all. */
export function useFirstScreenCount(total: number, first: number): number {
  return useAfterFirstFrame() ? total : Math.max(0, Math.min(total, first))
}

/**
 * How many rows of `rowPx` reach the bottom of the window when the first starts `abovePx` down the page. Give the
 * least the rows can start at: a row too many costs little, a row too few leaves a gap for a frame.
 */
export function rowsOnFirstScreen(rowPx: number, abovePx: number): number {
  if (typeof window === "undefined") return Number.POSITIVE_INFINITY
  return Math.max(1, Math.ceil((window.innerHeight - abovePx) / rowPx) + 1)
}

/** A page of titled groups of rows, top to bottom: where the first group starts at the least, and what each part takes (px). */
export type GroupedRowsLayout = { abovePx: number; headPx: number; rowPx: number; gapPx: number }

/**
 * How many rows of each group reach the bottom of the window (0: the group starts below it). A group that starts on
 * screen draws at least one row, so its title is there.
 */
export function groupedRowsOnFirstScreen(groupSizes: readonly number[], layout: GroupedRowsLayout): number[] {
  if (typeof window === "undefined") return [...groupSizes]
  const bottom = window.innerHeight
  let top = layout.abovePx
  return groupSizes.map((size) => {
    if (top >= bottom) return 0
    const rowsTop = top + layout.headPx
    const rows = Math.min(size, Math.max(1, Math.ceil((bottom - rowsTop) / layout.rowPx)))
    top = rowsTop + size * layout.rowPx + layout.gapPx
    return rows
  })
}

/** The room (px) the rows and groups left out of `drawn` will take. */
export function groupedRowsReserve(groupSizes: readonly number[], drawn: readonly number[], layout: GroupedRowsLayout): number {
  return groupSizes.reduce(
    (px, size, index) =>
      px + (size - (drawn[index] ?? 0)) * layout.rowPx + (drawn[index] ? 0 : layout.headPx + layout.gapPx),
    0,
  )
}

/**
 * Content that starts below the first screen: mounted right after a click's first frame, with `reserve` px held for it
 * until then. `startsAt` is the least it can start at (a taller window draws it with the first frame); `keepWhileAway`
 * is for content whose own state must outlive a visit elsewhere.
 */
export function BelowFirstScreen({
  children,
  reserve,
  startsAt,
  keepWhileAway,
}: {
  children: ReactNode
  reserve?: number
  startsAt?: number
  keepWhileAway?: boolean
}) {
  const whole = useAfterFirstFrame({ keepWhileAway, startsAt })
  if (whole) return <>{children}</>
  return reserve ? <div aria-hidden style={{ height: reserve }} /> : null
}
