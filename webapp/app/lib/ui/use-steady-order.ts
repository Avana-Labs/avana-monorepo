"use client"

import { useEffect, useMemo, useRef, useState } from "react"

type Order = { key: string; members: string; ids: readonly string[] }

/**
 * Rows sorted by the sort the user picks. While `held` (the pointer is over the rows) figures that change (rates,
 * balances, totals loading) update in place and never reorder the list under the pointer; once it leaves, the rows
 * take their sorted places. A row added or removed, or another sort, sorts the list at once.
 */
export function useSteadyOrder<T>(
  rows: readonly T[],
  idOf: (row: T) => string,
  sortKey: string,
  compare: (a: T, b: T) => number,
  held = false,
): T[] {
  const order = useRef<Order | null>(null)
  const idOfRef = useRef(idOf)
  idOfRef.current = idOf
  const compareRef = useRef(compare)
  compareRef.current = compare

  return useMemo(() => {
    const id = idOfRef.current
    const members = rows.map(id).sort().join("\n")
    const previous = order.current
    if (held && previous && previous.key === sortKey && previous.members === members) {
      const byId = new Map(rows.map((row) => [id(row), row]))
      return previous.ids.map((rowId) => byId.get(rowId)!)
    }
    const sorted = [...rows].sort(compareRef.current)
    order.current = { key: sortKey, members, ids: sorted.map(id) }
    return sorted
  }, [rows, sortKey, held])
}

/** How long rows stay still after a finger lifts and the page stops scrolling. */
export const TOUCH_HOLD_MS = 1_500

/**
 * True while the pointer is over the element given `hold`: the rows `useSteadyOrder` keeps still. A finger leaves
 * the rows as it lifts (and as the page starts scrolling under it): they stay still until the page has stopped
 * scrolling for a moment after the last touch.
 */
export function usePointerHold() {
  const [held, setHeld] = useState(false)
  const afterTouch = useRef<() => void>(() => {})
  useEffect(() => () => afterTouch.current(), [])
  const hold = useMemo(() => {
    const stopWaiting = () => afterTouch.current()
    const waitForStill = () => {
      stopWaiting()
      let timer = setTimeout(done, TOUCH_HOLD_MS)
      const scrolled = () => {
        clearTimeout(timer)
        timer = setTimeout(done, TOUCH_HOLD_MS)
      }
      function done() {
        stopWaiting()
        setHeld(false)
      }
      window.addEventListener("scroll", scrolled, { passive: true, capture: true })
      afterTouch.current = () => {
        clearTimeout(timer)
        window.removeEventListener("scroll", scrolled, { capture: true })
        afterTouch.current = () => {}
      }
    }
    return {
      onPointerEnter: () => {
        stopWaiting()
        setHeld(true)
      },
      onPointerLeave: (event: { pointerType?: string }) => {
        if (event.pointerType === "touch") return waitForStill()
        stopWaiting()
        setHeld(false)
      },
    }
  }, [])
  return { held, hold }
}
