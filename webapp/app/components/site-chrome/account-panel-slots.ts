"use client"

import { useCallback, useId, useSyncExternalStore } from "react"

/**
 * The account panel's live parts (the portfolio value and Recent activity) read the page's own providers: Convex, the
 * product sessions, prices and the display currency. The header sits above them, so the panel renders an empty slot
 * for each part, and the page tree portals the part into it (`AccountPanelDataHost`), the way the wallet SDK portals
 * into the header's wallet slots.
 */
// "health": the Notifications drawer's health card (Health factor, Net value, Deposited, Borrowed), drawn the same way.
export type AccountPanelSlotKind = "value" | "activity" | "health"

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

/**
 * Set when the pointer or focus reaches the account trigger (UX8): the panel's total starts loading and settling then,
 * so the first open shows it at once instead of a placeholder. It stays set for the page's life once reached.
 */
let warm = false

/** Called on the account trigger's hover or focus: start the panel's total before the click. */
export function warmAccountPanel(): void {
  if (warm) return
  warm = true
  emit()
}

/** Tests only: forget the warm-up, as a fresh page would. */
export function resetAccountPanelWarmForTests(): void {
  warm = false
}

const isWarmOrOpen = () => warm || slots.length > 0
const isWarm = () => warm
const noSlots = () => false

/**
 * Whether an account panel is open (its slots are mounted) or about to be (its trigger was reached). The session
 * providers then widen their route's scope to Portfolio's, so the panel's total and Activity read the same sessions on
 * every page (AN-11).
 */
export function useAccountPanelOpen(): boolean {
  return useSyncExternalStore(subscribe, isWarmOrOpen, noSlots)
}

/** Whether the account trigger has been reached, so the page tree settles the panel's total ahead of the open. */
export function useAccountPanelWarm(): boolean {
  return useSyncExternalStore(subscribe, isWarm, noSlots)
}

/** The slots open right now (read by the page tree's host). */
export function useAccountPanelSlots(): AccountPanelSlot[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
