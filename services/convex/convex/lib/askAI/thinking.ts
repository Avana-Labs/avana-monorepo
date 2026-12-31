// SPDX-License-Identifier: BUSL-1.1
// Copyright (c) 2026 Avana Labs

/**
 * How long a turn spent thinking, from the streamed chunks: each stretch runs from a reasoning chunk to the chunk that
 * ends it (its own end, or the first word or tool call after it), summed over the turn's steps.
 */
export function createThinkingClock(now: () => number = Date.now) {
  let since: number | null = null
  let total = 0
  return {
    chunk(type: string) {
      if (type === "reasoning-start" || type === "reasoning-delta") {
        since ??= now()
        return
      }
      if (since === null) return
      if (type === "reasoning-end" || /^(?:text|tool|source|file)/.test(type)) {
        total += Math.max(0, now() - since)
        since = null
      }
    },
    /** The time thought so far, in milliseconds; null when the turn never thought. */
    ms(): number | null {
      const open = since === null ? 0 : Math.max(0, now() - since)
      return total + open > 0 ? Math.round(total + open) : null
    },
  }
}
