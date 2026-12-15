"use client"

import { useSyncExternalStore } from "react"

/** The thread's context use, shown in the right panel's Environment instead of a ring in the input box (B1z15). */
export type AskAIContextUsage = { input: number; output: number; total: number }

let current: AskAIContextUsage | null = null
const listeners = new Set<() => void>()

export function publishAskAIContextUsage(next: AskAIContextUsage | null) {
  if (current?.input === next?.input && current?.output === next?.output && current?.total === next?.total) return
  current = next
  for (const listener of listeners) listener()
}

export function useAskAIContextUsage(): AskAIContextUsage | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
    () => null,
  )
}
