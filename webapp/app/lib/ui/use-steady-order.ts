"use client"

import { useMemo, useRef } from "react"

type Order = { key: string; members: string; ids: readonly string[] }

/**
 * Rows sorted once per sort the user picks: figures that change later (rates, balances, totals loading) update in
 * place and never reorder the list under the pointer. A row added or removed sorts the list again.
 */
export function useSteadyOrder<T>(
  rows: readonly T[],
  idOf: (row: T) => string,
  sortKey: string,
  compare: (a: T, b: T) => number,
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
    if (previous && previous.key === sortKey && previous.members === members) {
      const byId = new Map(rows.map((row) => [id(row), row]))
      return previous.ids.map((rowId) => byId.get(rowId)!)
    }
    const sorted = [...rows].sort(compareRef.current)
    order.current = { key: sortKey, members, ids: sorted.map(id) }
    return sorted
  }, [rows, sortKey])
}
