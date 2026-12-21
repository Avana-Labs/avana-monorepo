"use client"

import { useCallback, useSyncExternalStore } from "react"
import { everyWhileInUse, everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { CONFIG_COPY, CONFIG_READS, edgeQueryUrl, edgeSnapshotPath, PUBLISHED_READS } from "./edge-queries"

/**
 * Market data every visitor reads alike, taken from its edge copy ALONE: no Convex subscription.
 *
 * Convex checks these values once every five minutes and publishes what changed to the CDN in the same run (services/
 * convex edgeSnapshot.ts). A live subscription showed nothing newer, yet Convex ran each query again for every open tab
 * at every write and sent the whole answer down again. The copies cost a visitor 51 KB of CDN traffic a page and Convex
 * nothing, with one visitor or a million.
 *
 * Only the index (the explorers copy) is checked: once a minute while someone uses the page, once a sample while nobody
 * does (a price on an open screen must not look stale), never in a hidden tab. It is written after every sample and
 * names each file's time, so a file is fetched again only when Convex wrote a newer one, and an unchanged file is as
 * good as the index is new.
 *
 * A copy that is missing, unreadable or not confirmed for {@link COPY_MAX_AGE_MS} is `failed`: the caller subscribes to
 * Convex, and the last value stays until that answers. One failed check of a copy still young enough changes nothing.
 */
const CHECK_MS = 60_000
const SAMPLE_MS = 5 * 60_000
/**
 * Prices are stale once two samples in a row are missed. The 5 minutes Convex answers with is one sample exactly: a copy
 * seconds behind its sample would show "stale prices" on every page every five minutes.
 */
export const PRICES_STALE_AFTER_MS = 2 * SAMPLE_MS
/** Three samples of five minutes: a copy no index confirmed for this long means Convex stopped publishing. */
const COPY_MAX_AGE_MS = 15 * 60_000

type Answer = { status: "loading" } | { status: "ready"; value: unknown } | { status: "failed"; value?: unknown }
type Copy = { value: unknown; at?: number; also?: Record<string, unknown>; files?: Record<string, number> }
type Entry = {
  answer: Answer
  also: Map<string, Answer>
  text: string | null
  /** When Convex wrote the file, and until when its values are known to hold. */
  at: number
  validAt: number
  files: Record<string, number> | undefined
  listeners: Set<() => void>
  running: Promise<void> | null
}

const LOADING: Answer = { status: "loading" }
const MISSING: Answer = { status: "failed" }
const entries = new Map<string, Entry>()
let stopClock: (() => void) | null = null

function entryOf(url: string): Entry {
  let entry = entries.get(url)
  if (!entry) entries.set(url, (entry = { answer: LOADING, also: new Map(), text: null, at: 0, validAt: 0, files: undefined, listeners: new Set(), running: null }))
  return entry
}

const indexUrl = () => edgeQueryUrl(CONFIG_COPY, {})
const pathOf = (url: string) => url.slice(url.lastIndexOf("/edge/") + 1)

/** Until when a file's values hold: the index's time when it names no newer file, else the time of that newer file. */
function validUntil(url: string, at: number): number {
  const index = entryOf(indexUrl())
  const named = index.files?.[pathOf(url)]
  if (named === undefined) return at
  return at >= named ? Math.max(at, index.validAt) : named
}

/** The price rows as checked at `validAt`: the file is written when a price changes, and carries that check's time. */
function checkedPrices(value: unknown, laterMs: number): unknown {
  const snapshot = value as { prices?: { updatedAt: number }[]; status?: { updatedAt: number | null } } | null
  if (laterMs <= 0 || !snapshot?.prices || !snapshot.status) return value
  const { updatedAt } = snapshot.status
  return {
    ...snapshot,
    prices: snapshot.prices.map((row) => ({ ...row, updatedAt: row.updatedAt + laterMs })),
    status: { ...snapshot.status, updatedAt: updatedAt === null ? null : updatedAt + laterMs },
  }
}
const PRICES_PATH = edgeSnapshotPath("prices:getPriceSnapshot", {})

function answerWith(entry: Entry, url: string, copy: Copy) {
  const value = pathOf(url) === PRICES_PATH ? checkedPrices(copy.value, entry.validAt - entry.at) : copy.value
  // The same values again keep the object the page already drew from, so nothing renders for them.
  const text = JSON.stringify(value)
  if (entry.answer.status !== "ready" || entry.text !== text) entry.answer = { status: "ready", value }
  entry.text = text
  entry.also = new Map(
    Object.entries(copy.also ?? {}).map(([key, answer]) => {
      const last = entry.also.get(key)
      return [key, last?.status === "ready" && JSON.stringify(last.value) === JSON.stringify(answer) ? last : { status: "ready", value: answer }]
    }),
  )
}

function read(url: string): Promise<void> {
  const entry = entryOf(url)
  const index = url === indexUrl()
  return (entry.running ??= fetch(url)
    .then((response) => (response.ok ? (response.json() as Promise<Copy>) : Promise.reject(new Error(String(response.status)))))
    .then(async (copy) => {
      const at = typeof copy.at === "number" ? copy.at : Date.now()
      // An old file is a good one when the index still names it.
      if (!index && Date.now() - at > COPY_MAX_AGE_MS && Date.now() - validUntil(url, at) > COPY_MAX_AGE_MS) await read(indexUrl())
      const validAt = index ? at : validUntil(url, at)
      if (Date.now() - validAt > COPY_MAX_AGE_MS) throw new Error("Convex stopped publishing this copy")
      Object.assign(entry, { at, validAt, ...(index ? { files: copy.files } : {}) })
      answerWith(entry, url, copy)
    })
    .catch(() => failUnlessYoung(entry))
    .finally(() => {
      entry.running = null
      notify(entry)
    }))
}

function failUnlessYoung(entry: Entry) {
  const last = entry.answer.status === "loading" ? undefined : entry.answer.value
  if (entry.answer.status !== "ready" || Date.now() - entry.validAt > COPY_MAX_AGE_MS) entry.answer = { status: "failed", value: last }
}

function notify(entry: Entry) {
  for (const listener of [...entry.listeners]) listener()
}

/** Asks the index, then only for the files it names a newer copy of; every file when it names none (/api/q). */
async function check(): Promise<void> {
  const used = [...entries].filter(([url, { listeners, answer }]) => url !== indexUrl() && listeners.size > 0 && answer.status !== "failed")
  const index = entryOf(indexUrl())
  if (used.length === 0 && (index.listeners.size === 0 || index.answer.status === "failed")) return
  await read(indexUrl())
  for (const [url, entry] of used) {
    const named = index.files?.[pathOf(url)]
    if (named === undefined || named > entry.at) void read(url)
    else {
      const validAt = validUntil(url, entry.at)
      const laterMs = validAt - entry.validAt
      entry.validAt = validAt
      if (entry.answer.status === "ready" && laterMs > 0 && pathOf(url) === PRICES_PATH) answerWith(entry, url, { value: checkedPrices(entry.answer.value, laterMs) })
      else failUnlessYoung(entry)
      notify(entry)
    }
  }
}

function startClock(): () => void {
  const inUse = everyWhileInUse(() => void check(), CHECK_MS)
  const stopIdle = everyWhileVisible(() => void check(), SAMPLE_MS)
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
