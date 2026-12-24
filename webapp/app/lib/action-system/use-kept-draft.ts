"use client"

import { useEffect, useState, type Dispatch, type SetStateAction } from "react"

/**
 * What a form holds, kept across the remount a currency or language change makes (`CurrencyDisplayBoundary` rebuilds
 * the page so every figure is in the new one): the typed amount and the picked market were lost with it.
 *
 * A page can rebuild its form twice (the home page draws the signed-out card, then the wallet's), so a value may be read
 * back for a moment after the change, not once. A form closed at any other time leaves nothing behind.
 */
const REBUILD_MS = 5_000
let display = ""
let rebuildingUntil = 0
const drafts = new Map<string, { value: unknown; open: boolean }>()

const rebuilding = () => Date.now() < rebuildingUntil

/** Called by the boundary with what it is about to draw in; a change lets each open form's values be read back. */
export function noteDisplay(key: string) {
  if (key === display) return
  if (display && !rebuilding()) {
    for (const [name, draft] of drafts) if (!draft.open) drafts.delete(name)
  }
  rebuildingUntil = display ? Date.now() + REBUILD_MS : 0
  display = key
}

/** `useState`, whose value the rebuilt form starts from. `key` names the form and the field. */
export function useKeptDraft<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const kept = rebuilding() ? drafts.get(key) : undefined
    if (kept) return kept.value as T
    return typeof initial === "function" ? (initial as () => T)() : initial
  })
  useEffect(() => {
    drafts.set(key, { value, open: true })
  }, [key, value])
  useEffect(
    () => () => {
      const draft = drafts.get(key)
      if (!draft) return
      if (rebuilding()) draft.open = false
      else drafts.delete(key)
    },
    [key],
  )
  return [value, setValue]
}
