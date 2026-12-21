"use client"

import { useCallback, useSyncExternalStore } from "react"
import { everyWhileInUse, everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { CONFIG_COPY, CONFIG_READS, edgeQueryUrl, edgeSnapshotPath, PUBLISHED_READS } from "./edge-queries"

/**
 * Market data every visitor reads alike, taken from its edge copy ALONE: no Convex subscription.
 *
 * Convex writes these values once every five minutes and publishes a copy to the CDN in the same run (services/convex
 * edgeSnapshot.ts). A live subscription showed nothing newer, yet Convex ran each query again for every open tab at
 * every write and sent the whole answer down again. The copy costs a visitor 51 KB of CDN traffic a page and Convex
 * nothing, with one visitor or a million. It is checked once a minute while someone uses the page and once a sample
 * while nobody does (a price on an open screen must not look stale); a hidden tab asks for nothing.
 *
 * A copy that is missing, unreadable or older than {@link COPY_MAX_AGE_MS} is `failed`: the caller subscribes to Convex,
 * and the last value stays until that answers. One failed check of a copy still young enough changes nothing.
 */
const CHECK_MS = 60_000
const SAMPLE_MS = 5 * 60_000
/**
 * Prices are stale once two samples in a row are missed. The 5 minutes Convex answers with is one sample exactly: a copy
 * seconds behind its sample would show "stale prices" on every page every five minutes.
 */
export const PRICES_STALE_AFTER_MS = 2 * SAMPLE_MS
/** Three samples of five minutes: a copy older than this means Convex stopped publishing. */
const COPY_MAX_AGE_MS = 15 * 60_000

type Answer = { status: "loading" } | { status: "ready"; value: unknown } | { status: "failed"; value?: unknown }
type Entry = { answer: Answer; also: Map<string, Answer>; text: string | null; at: number; listeners: Set<() => void>; running: Promise<void> | null }

const LOADING: Answer = { status: "loading" }
const MISSING: Answer = { status: "failed" }
const entries = new Map<string, Entry>()
let stopClock: (() => void) | null = null

function entryOf(url: string): Entry {
  let entry = entries.get(url)
  if (!entry) entries.set(url, (entry = { answer: LOADING, also: new Map(), text: null, at: 0, listeners: new Set(), running: null }))
  return entry
}

function read(url: string): Promise<void> {
  const entry = entryOf(url)
  return (entry.running ??= fetch(url)
    .then((response) => (response.ok ? (response.json() as Promise<{ value: unknown; at?: number; also?: Record<string, unknown> }>) : Promise.reject(new Error(String(response.status)))))
    .then(({ value, at, also = {} }) => {
      if (typeof at === "number" && Date.now() - at > COPY_MAX_AGE_MS) throw new Error("Convex stopped publishing this copy")
      const text = JSON.stringify([value, also])
      entry.at = typeof at === "number" ? at : Date.now()
      // The same values again keep the object the page already drew from, so nothing renders for them.
      if (entry.answer.status === "ready" && entry.text === text) return
      entry.text = text
      entry.answer = { status: "ready", value }
      entry.also = new Map(Object.entries(also).map(([key, answer]) => [key, { status: "ready", value: answer }]))
    })
    .catch(() => {
      const last = entry.answer.status === "loading" ? undefined : entry.answer.value
      if (entry.answer.status !== "ready" || Date.now() - entry.at > COPY_MAX_AGE_MS) entry.answer = { status: "failed", value: last }
    })
    .finally(() => {
      entry.running = null
      for (const listener of [...entry.listeners]) listener()
    }))
}

function startClock(): () => void {
  const check = () => {
    for (const [url, { listeners, answer }] of entries) if (listeners.size > 0 && answer.status !== "failed") void read(url)
  }
  const inUse = everyWhileInUse(check, CHECK_MS)
  const stopIdle = everyWhileVisible(check, SAMPLE_MS)
  return () => {
    inUse.stop()
    stopIdle()
  }
}

function subscribe(url: string, listener: () => void): () => void {
  const entry = entryOf(url)
  entry.listeners.add(listener)
  if (entry.answer.status === "loading") void read(url)
  stopClock ??= startClock()
  return () => {
    entry.listeners.delete(listener)
    if ([...entries.values()].some(({ listeners }) => listeners.size > 0)) return
    stopClock?.()
    stopClock = null
  }
}

/** A configuration read's answer inside the copy that holds them all. */
function configAnswer(url: string, key: string): Answer {
  const { answer, also } = entryOf(url)
  // Inside a copy that failed later on, the last answer still stands: configuration changes with a release.
  return also.get(key) ?? (answer.status === "loading" ? LOADING : MISSING)
}

/** The edge copy of a public read; null for a read that has none (it is per wallet or per market) or without a page. */
export function usePublicRead(name: string, args: Record<string, unknown> | null): Answer | null {
  const config = args && CONFIG_READS.has(name) ? edgeSnapshotPath(name, args) : null
  const url = config ? edgeQueryUrl(CONFIG_COPY, {}) : args && PUBLISHED_READS.has(name) ? edgeQueryUrl(name, args) : null
  return useSyncExternalStore(
    useCallback((listener: () => void) => (url ? subscribe(url, listener) : () => undefined), [url]),
    () => (!url ? null : config ? configAnswer(url, config) : entryOf(url).answer),
    () => (url ? LOADING : null),
  )
}

/** Tests only: forget every copy. */
export function resetPublicReads() {
  entries.clear()
  stopClock?.()
  stopClock = null
}
