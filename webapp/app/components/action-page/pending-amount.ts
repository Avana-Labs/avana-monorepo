"use client"

import { createContext, useContext, useSyncExternalStore } from "react"

export type PendingSelection = { start: number; end: number }

type Entry = {
  amount: string
  sources: number
  selection: PendingSelection | null
  selectionAt: number
  updatedAt: number
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()
let version = 0

function notify() {
  version += 1
  for (const listener of listeners) listener()
}

export function subscribePendingAmounts(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function pendingAmountsVersion() {
  return version
}

export const PendingAmountScopeContext = createContext<string | null>(null)

export function usePendingAmountKey(label: string): string {
  const scope = useContext(PendingAmountScopeContext)
  return `${scope ?? ""}|${label}`
}

/** A value nobody took over within this long is left behind (another visit's), not handed to a new form. */
const ENTRY_FRESH_MS = 10_000

export function isFreshPendingAmount(entry: Readonly<Entry>): boolean {
  return entry.sources > 0 || Date.now() - entry.updatedAt <= ENTRY_FRESH_MS
}

export function readPendingAmount(key: string): Readonly<Entry> | null {
  return entries.get(key) ?? null
}

export function usePendingAmount(key: string): string {
  useSyncExternalStore(subscribePendingAmounts, pendingAmountsVersion, pendingAmountsVersion)
  return entries.get(key)?.amount ?? ""
}

export function openPendingAmountSource(key: string) {
  const entry = entries.get(key)
  if (entry) entry.sources += 1
  else entries.set(key, { amount: "", sources: 1, selection: null, selectionAt: 0, updatedAt: Date.now() })
}

export function writePendingAmount(key: string, amount: string) {
  const entry = entries.get(key)
  if (entry) {
    entry.amount = amount
    entry.updatedAt = Date.now()
  } else entries.set(key, { amount, sources: 0, selection: null, selectionAt: 0, updatedAt: Date.now() })
  notify()
}

export function closePendingAmountSource(key: string, selection: PendingSelection | null) {
  const entry = entries.get(key)
  if (!entry) return
  entry.sources = Math.max(0, entry.sources - 1)
  entry.selection = selection
  entry.selectionAt = Date.now()
  entry.updatedAt = Date.now()
  if (entry.sources === 0 && entry.amount === "" && !selection) entries.delete(key)
  notify()
}

/** How long a left input's focus stays to be taken back: the replacing form mounts in the same moment, not later. */
const SELECTION_FRESH_MS = 1500

/** The focus and caret a waiting card left with, while still fresh (a later visit never takes the focus). */
export function freshPendingSelection(entry: Readonly<Entry> | null): PendingSelection | null {
  if (!entry?.selection) return null
  return Date.now() - entry.selectionAt <= SELECTION_FRESH_MS ? entry.selection : null
}

export function takePendingAmount(key: string) {
  entries.delete(key)
}

export function clearPendingAmounts() {
  entries.clear()
  notify()
}
