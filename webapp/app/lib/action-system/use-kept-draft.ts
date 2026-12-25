"use client"

import { useEffect, useState, type Dispatch, type SetStateAction } from "react"

/** A page can rebuild its form twice (the home page draws the signed-out card, then the wallet's), so a value may be read back for a moment after the change, not once. */
const REBUILD_MS = 5_000
let display = ""
let rebuildingUntil = 0
const drafts = new Map<string, { value: unknown; open: boolean }>()

const rebuilding = () => Date.now() < rebuildingUntil

export function noteDisplay(key: string) {
  if (key === display) return
  if (display && !rebuilding()) {
    for (const [name, draft] of drafts) if (!draft.open) drafts.delete(name)
  }
  rebuildingUntil = display ? Date.now() + REBUILD_MS : 0
  display = key
}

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
