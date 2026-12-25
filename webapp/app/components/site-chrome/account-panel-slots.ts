"use client"

import { useCallback, useId, useSyncExternalStore } from "react"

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

let warm = false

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

export function useAccountPanelOpen(): boolean {
  return useSyncExternalStore(subscribe, isWarmOrOpen, noSlots)
}

export function useAccountPanelWarm(): boolean {
  return useSyncExternalStore(subscribe, isWarm, noSlots)
}

export function useAccountPanelSlots(): AccountPanelSlot[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
