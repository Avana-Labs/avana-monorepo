"use client"

import { useCallback, useId, useSyncExternalStore } from "react"

/**
 * The account panel's live parts (the portfolio value and Recent activity) read the page's own providers: Convex, the
 * product sessions, prices and the display currency. The header sits above them, so the panel renders an empty slot
 * for each part, and the page tree portals the part into it (`AccountPanelDataHost`), the way the wallet SDK portals
 * into the header's wallet slots.
 */
export type AccountPanelSlotKind = "value" | "activity"

export type AccountPanelSlot = { id: string; kind: AccountPanelSlotKind; element: HTMLElement }

let slots: AccountPanelSlot[] = []
const listeners = new Set<() => void>()

function emit() {
  for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const EMPTY: AccountPanelSlot[] = []
const getSnapshot = () => slots
const getServerSnapshot = () => EMPTY

/** Ref callback for a slot element: registered while it is mounted. */
export function useAccountPanelSlotRef(kind: AccountPanelSlotKind) {
  const id = useId()
  return useCallback(
    (element: HTMLElement | null) => {
      if (element) {
        slots = [...slots.filter((slot) => slot.id !== id), { id, kind, element }]
        emit()
      } else if (slots.some((slot) => slot.id === id)) {
        slots = slots.filter((slot) => slot.id !== id)
        emit()
      }
    },
    [id, kind],
  )
}

/** The slots open right now (read by the page tree's host). */
export function useAccountPanelSlots(): AccountPanelSlot[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
