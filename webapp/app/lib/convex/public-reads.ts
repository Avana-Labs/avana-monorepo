"use client"

import { useCallback, useSyncExternalStore } from "react"
import { everyWhileInUse, everyWhileVisible } from "@/app/lib/chain/visible-interval"
import { apiQueryUrl, CONFIG_COPY, CONFIG_READS, EDGE_ONLY_READS, edgeQueryUrl, edgeSnapshotPath, PUBLISHED_READS } from "./edge-queries"

/**
 * Market data every visitor reads alike, taken from its edge copy ALONE: no Convex subscription.
 *
 * Convex checks these values once every five minutes and publishes what changed to the CDN in the same run (services/
 * convex edgeSnapshot.ts). A live subscription showed nothing newer, yet Convex ran each query again for every open tab
 * at every write and sent the whole answer down again. The copies cost a visitor 51 KB of CDN traffic a page and Convex
 * nothing, with one visitor or a million.
 *
 * Only the index (the explorers copy) is checked, and only once a sample: Convex writes it after every sample and it
 * says when, so the next check waits until the next one can be there (a request per tab every five minutes, not every
 * minute), and never runs in a hidden tab. It names each file's time, so a file is fetched again only when Convex wrote
 * a newer one, and an unchanged file is as good as the index is new.
 *
 * A copy that is missing, unreadable or not confirmed for {@link COPY_MAX_AGE_MS} is read from /api/q instead: the same
 * read answered by Convex once per CDN copy, however many tabs ask (and the file is tried again every quarter of an
 * hour). Before, every such tab subscribed to Convex, which ran the query again for each of them at every sample.
 * Only when that fails too is the read `failed` and the caller subscribes; the last value stays until that answers.
 * One failed check of a copy still young enough changes nothing.
 *
 * The reads of EDGE_ONLY_READS have no file: each comes from /api/q and is asked again when its copy has served its
 * time, while someone uses the page.
 */
const CHECK_MS = 60_000
const SAMPLE_MS = 5 * 60_000
/**
 * How long after a sample its index can be read: the sample's own run, then the minute the edge may still serve the
 * older file (edgeSnapshot.ts EDGE_MAX_AGE_SECONDS).
 */
export const INDEX_LAG_MS = 75_000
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
  /** The same read at /api/q, asked when the file fails; null when the copy is already that. */
  api: string | null
  /** Reading from /api/q since this time (0: reading the file). */
  apiSince: number
  /** A read with no file (EDGE_ONLY_READS): how long one answer stands. */
  everyMs: number | undefined
}

const LOADING: Answer = { status: "loading" }
const MISSING: Answer = { status: "failed" }
const entries = new Map<string, Entry>()
let stopClock: (() => void) | null = null

function entryOf(url: string): Entry {
  let entry = entries.get(url)
  if (!entry) entries.set(url, (entry = { answer: LOADING, also: new Map(), text: null, at: 0, validAt: 0, files: undefined, listeners: new Set(), running: null, api: null, apiSince: 0, everyMs: undefined }))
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

const old = (at: number) => Date.now() - at > COPY_MAX_AGE_MS
/** When the clock last asked for the index. */
let indexAsked = 0

/** Takes one answer from `source`: the read's file, or /api/q (read from Convex for this copy, so as new as it gets). */
async function take(url: string, entry: Entry, source: string): Promise<void> {
  const index = url === indexUrl()
  const response = await fetch(source)
  if (!response.ok) throw new Error(String(response.status))
  const copy = (await response.json()) as Copy
  const file = source === url && entry.everyMs === undefined
  const at = file && typeof copy.at === "number" ? copy.at : Date.now()
  // An old file is a good one when the index still names it.
  if (file && !index && old(at) && old(validUntil(url, at))) await read(indexUrl())
  const validAt = file && !index ? validUntil(url, at) : at
  if (old(validAt)) throw new Error("Convex stopped publishing this copy")
  Object.assign(entry, { at, validAt, ...(index ? { files: file ? copy.files : undefined } : {}) })
  answerWith(entry, url, copy)
}

async function load(url: string, entry: Entry): Promise<void> {
  if (url === indexUrl()) entry.api ??= apiQueryUrl(CONFIG_COPY, {})
  // The file is tried again once in a while: Convex may be publishing again.
  if (entry.apiSince > 0 && old(entry.apiSince)) entry.apiSince = 0
  if (entry.apiSince === 0) {
    try {
      return await take(url, entry, url)
    } catch {
      // One failed check of a copy still young enough changes nothing.
      if (entry.answer.status === "ready" && !old(entry.validAt)) return
      if (!entry.api || entry.api === url) return failUnlessYoung(entry)
      entry.apiSince = Date.now()
    }
  }
  await take(url, entry, entry.api!).catch(() => failUnlessYoung(entry))
}

function read(url: string): Promise<void> {
  const entry = entryOf(url)
  return (entry.running ??= load(url, entry).finally(() => {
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

/**
 * Asks the index when the next sample's can be there, then only for the files it names a newer copy of; every file when
 * it names none (/api/q). A read with its own clock is asked when its copy has served its time.
 */
async function check(inUse: boolean): Promise<void> {
  const now = Date.now()
  const used = [...entries].filter(([url, { listeners, answer }]) => url !== indexUrl() && listeners.size > 0 && answer.status !== "failed")
  if (inUse) for (const [url, entry] of used) if (entry.everyMs !== undefined && now - entry.at >= entry.everyMs) void read(url)
  const files = used.filter(([, entry]) => entry.everyMs === undefined)
  const index = entryOf(indexUrl())
  if (files.length === 0 && (index.listeners.size === 0 || index.answer.status === "failed")) return
  // Convex writes the index once a sample: until the next one can be there, the one in hand is the newest. With no
  // index of files (/api/q answers), a tab in use asks once a minute and an untouched one once a sample.
  const named = index.answer.status === "ready" && index.files !== undefined
  if (now < (named ? index.at + SAMPLE_MS + INDEX_LAG_MS : inUse ? 0 : indexAsked + SAMPLE_MS)) return
  indexAsked = now
  await read(indexUrl())
  for (const [url, entry] of files) {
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
  // Both look once a minute and ask only what is due: the index once a sample on any visible tab (a price on an open
  // screen must not look stale), a read with its own clock only while someone uses the page.
  const inUse = everyWhileInUse(() => void check(true), CHECK_MS)
  const stopIdle = everyWhileVisible(() => void check(false), CHECK_MS)
  return () => {
    inUse.stop()
    stopIdle()
  }
}

function subscribe(url: string, api: string, everyMs: number | undefined, listener: () => void): () => void {
  const entry = entryOf(url)
  Object.assign(entry, { api, everyMs })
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

/** The edge copy of a public read; null for a read that has none (it is per wallet) or without a page. */
export function usePublicRead(name: string, args: Record<string, unknown> | null): Answer | null {
  const config = args && CONFIG_READS.has(name) ? edgeSnapshotPath(name, args) : null
  const everyMs = args && !config && EDGE_ONLY_READS.has(name) ? EDGE_ONLY_READS.get(name)! * 1_000 : undefined
  const url = config ? edgeQueryUrl(CONFIG_COPY, {}) : args && (PUBLISHED_READS.has(name) || everyMs !== undefined) ? edgeQueryUrl(name, args) : null
  const api = config ? apiQueryUrl(CONFIG_COPY, {}) : args ? apiQueryUrl(name, args) : ""
  return useSyncExternalStore(
    useCallback((listener: () => void) => (url ? subscribe(url, api, everyMs, listener) : () => undefined), [url, api, everyMs]),
    () => (!url ? null : config ? configAnswer(url, config) : entryOf(url).answer),
    () => (url ? LOADING : null),
  )
}

/**
 * One answer of a published read outside a page's own reads (Ask AI's market rows): the copy in hand while it is no older
 * than a sample, else the file again. Undefined when neither the file nor /api/q answers.
 */
export async function readPublicOnce(name: string): Promise<unknown> {
  const url = edgeQueryUrl(name, {})
  const entry = entryOf(url)
  entry.api ??= apiQueryUrl(name, {})
  if (entry.answer.status !== "ready" || Date.now() - entry.validAt > SAMPLE_MS + INDEX_LAG_MS) await read(url)
  return entry.answer.status === "ready" ? entry.answer.value : undefined
}

/** Tests only: forget every copy. */
export function resetPublicReads() {
  entries.clear()
  indexAsked = 0
  stopClock?.()
  stopClock = null
}
