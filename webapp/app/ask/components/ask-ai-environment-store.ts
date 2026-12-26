"use client"

import { useSyncExternalStore } from "react"

export type AskAIContextUsage = { input: number; output: number; total: number }

type TurnUsage = { inputTokens: number; outputTokens: number; totalTokens: number }

/** The chat's context: the largest one turn sent and wrote so far, so the meter never falls between turns of one chat. */
export function chatContextUsage(turns: readonly (TurnUsage | null | undefined)[]): TurnUsage | undefined {
  let peak: TurnUsage | undefined
  for (const turn of turns)
    if (turn && (!peak || turn.inputTokens + turn.outputTokens > peak.inputTokens + peak.outputTokens)) peak = turn
  return peak
}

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
