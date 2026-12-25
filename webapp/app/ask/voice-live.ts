"use client"

import { useSyncExternalStore } from "react"

export type LiveVoice = {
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
export function useVoiceLive(): boolean {
  return useSyncExternalStore(subscribe, () => live !== null, () => false)
}
