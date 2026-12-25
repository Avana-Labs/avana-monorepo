"use client"

import { useSyncExternalStore } from "react"

/** The one dictation going on in this tab, whatever page is showing: the header marks Ask AI while it listens. */
export type LiveVoice = {
  /** Stops listening and hands over the words so far. */
  end: () => string
}
let live: LiveVoice | null = null
const listeners = new Set<() => void>()

export const liveVoice = () => live
export function setLiveVoice(next: LiveVoice | null) {
  live = next
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
/** Whether Ask AI's mic is on, on any page. */
export function useVoiceLive(): boolean {
  return useSyncExternalStore(subscribe, () => live !== null, () => false)
}
