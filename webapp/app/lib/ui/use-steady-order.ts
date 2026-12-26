"use client"

import { useMemo, useRef, useState } from "react"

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

/** True while the pointer is over the element given `hold`: the rows `useSteadyOrder` keeps still. */
export function usePointerHold() {
  const [held, setHeld] = useState(false)
  const hold = useMemo(() => ({ onPointerEnter: () => setHeld(true), onPointerLeave: () => setHeld(false) }), [])
  return { held, hold }
}
