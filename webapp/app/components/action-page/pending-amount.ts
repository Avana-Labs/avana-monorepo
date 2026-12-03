"use client"

import { createContext, useContext, useSyncExternalStore } from "react"

/**
 * The amount typed into an action form while it waits for its data (A13). The waiting form's input is a real input:
 * what is typed is kept here, under the action and the card's label, and the form that replaces it takes it over with
 * the caret where it was. Two sides:
 * - the waiting card (a source) writes every keystroke and, when it leaves, the input's selection if it had focus;
 * - the real card (a target) follows the entry while a source is there (a detail sidebar builds its real form out of
 *   sight beside the waiting one) and, once none is left, takes the entry over: the value, then the focus and caret.
 * An entry no form took over stays for the tab's life, so a tab switched back to shows what was typed in it.
 */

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

/**
 * The action a card belongs to (product, kind, market): a detail sidebar's actions set it (ResponsiveDetailAction).
 * A full action page and the Trade page show one form at a time, so there the card's label is enough.
 */
export const PendingAmountScopeContext = createContext<string | null>(null)

/** The key of a card: its action (the scope) and its label. */
export function usePendingAmountKey(label: string): string {
  const scope = useContext(PendingAmountScopeContext)
  return `${scope ?? ""}|${label}`
}

/** A value nobody took over within this long is left behind (another visit's), not handed to a new form. */
const ENTRY_FRESH_MS = 10_000

/** Whether a left entry is still this moment's, for a form to take over. */
export function isFreshPendingAmount(entry: Readonly<Entry>): boolean {
  return entry.sources > 0 || Date.now() - entry.updatedAt <= ENTRY_FRESH_MS
}

export function readPendingAmount(key: string): Readonly<Entry> | null {
  return entries.get(key) ?? null
}

/** The waiting card's value, read during render. */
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

/** The waiting card leaves: with the input's selection when it had focus, for the real input to take back. */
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

/** The real card has the value: the entry is done. */
export function takePendingAmount(key: string) {
  entries.delete(key)
}

/** Drops every entry (tests). */
export function clearPendingAmounts() {
  entries.clear()
  notify()
}
