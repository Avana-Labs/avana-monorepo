"use client"

import * as navigation from "next/navigation"
import { startTransition, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

/** Nothing else changes: the server's page, a back/forward move and an address with a #hash draw whole at once, and so does a test without a router. */

const SERVED_PAGE_ID = "_b_0_"

let traversing = false

/** One user of the hook: how to set it, and whether its page is on screen. */
type Part = { set: (whole: boolean) => void; shown: boolean }

const trimmed = new Set<WeakRef<Part>>()

/** How long after a move its page is surely shown: the hidden pages it did not show are cut back again. */
const TRIM_AGAIN_MS = 1_000

function trim(ref: WeakRef<Part>) {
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
  keepWhileAway?: boolean
  startsAt?: number
}

/** False for the first frame of a page opened by a click, and again for the first frame each time that page is shown again by a click; true otherwise. */
export function useAfterFirstFrame({ keepWhileAway = false, startsAt }: Options = {}): boolean {
  const byClick = useOpenedByClick()
  const [whole, setWhole] = useState(
    () => !byClick || traversing || window.location.hash !== "" || onFirstScreen(startsAt),
  )
  const [part] = useState<Part>(() => ({ set: setWhole, shown: false }))
  const trimTimer = useRef(0)
  const openedAt = useRef<string | null>(null)

  useIsomorphicLayoutEffect(() => {
    part.shown = true
    window.clearTimeout(trimTimer.current)
    openedAt.current ??= window.location.pathname
    if (!whole && onFirstScreen(startsAt)) setWhole(true)
    const cancel = whole ? undefined : afterPaint(() => startTransition(() => setWhole(true)))
    return () => {
      part.shown = false
      cancel?.()
      if (keepWhileAway) return
      trimTimer.current = window.setTimeout(() => {
        if (window.location.pathname !== openedAt.current && !onFirstScreen(startsAt)) trim(new WeakRef(part))
      }, 0)
    }
  }, [keepWhileAway, part, startsAt, whole])

  return whole
}

export function useFirstScreenCount(total: number, first: number): number {
  return useAfterFirstFrame() ? total : Math.max(0, Math.min(total, first))
}

export function rowsOnFirstScreen(rowPx: number, abovePx: number): number {
  if (typeof window === "undefined") return Number.POSITIVE_INFINITY
  return Math.max(1, Math.ceil((window.innerHeight - abovePx) / rowPx) + 1)
}

export type GroupedRowsLayout = { abovePx: number; headPx: number; rowPx: number; gapPx: number }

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

export function groupedRowsReserve(groupSizes: readonly number[], drawn: readonly number[], layout: GroupedRowsLayout): number {
  return groupSizes.reduce(
    (px, size, index) =>
      px + (size - (drawn[index] ?? 0)) * layout.rowPx + (drawn[index] ? 0 : layout.headPx + layout.gapPx),
    0,
  )
}

/** `startsAt` is the least it can start at (a taller window draws it with the first frame); `keepWhileAway` is for content whose own state must outlive a visit elsewhere. */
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
